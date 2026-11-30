import type { Knex } from "knex";

/**
 * Milestone 7c — agent registration and office licences (SPEC §3, §9, §26).
 * - `agent_applications`: a registration (become an agent) or a licence renewal for the
 *   agent's office. Status values exactly as SPEC §3. Routed by the office area to the
 *   deepest-scope supervisor (else the super_admin's queue). One open registration per user,
 *   one open renewal per company.
 * - `agent_application_documents`: private files (encrypted at rest under PRIVATE_UPLOAD_DIR,
 *   never under /uploads), one row per file so each can be removed and each view audited.
 *   Replaces the spec's `documents jsonb`.
 * - `companies`: the DLS licence belongs to the office: expiry, who verified it and when (a
 *   manual check against DLS), the commercial registration, the office area, company or
 *   individual office, and the last licence reminder (the job sends one every 2 days).
 * - `countries.license_grace_days` (default 15): after expiry the agent may still submit for
 *   this many days; then submissions stop until a renewal is approved.
 * - `users.agent_signup_at`: registered as an agent; no listings until approved.
 */

const STATUSES = ["submitted", "under_review", "info_requested", "approved", "rejected"];
const OPEN = `('submitted', 'under_review', 'info_requested')`;
const inList = (values: string[]) => values.map((v) => `'${v}'`).join(", ");

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("companies", (t) => {
    t.text("kind").notNullable().defaultTo("company");
    t.text("commercial_registration_number");
    t.date("license_expires_on");
    t.integer("license_verified_by").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("license_verified_at", { useTz: true });
    t.date("license_reminded_on");
    t.integer("office_admin_area_id").references("id").inTable("admin_areas").onDelete("RESTRICT");
    t.check("kind IN ('company', 'individual')", [], "companies_kind");
  });
  // One DLS licence = one office.
  await knex.raw("CREATE UNIQUE INDEX companies_license_number ON companies (lower(license_number)) WHERE license_number IS NOT NULL");
  await knex.raw("CREATE INDEX companies_license_expiry ON companies (license_expires_on) WHERE license_expires_on IS NOT NULL");

  await knex.schema.alterTable("countries", (t) => {
    t.integer("license_grace_days").notNullable().defaultTo(15);
    t.check("license_grace_days BETWEEN 0 AND 180", [], "countries_license_grace_days");
  });

  await knex.schema.alterTable("users", (t) => {
    t.timestamp("agent_signup_at", { useTz: true });
  });

  await knex.schema.createTable("agent_applications", (t) => {
    t.increments("id");
    t.text("kind").notNullable();
    t.integer("user_id").notNullable().references("id").inTable("users").onDelete("RESTRICT");
    // Registration: set on approval (new or linked company). Renewal: the agent's company.
    t.integer("company_id").references("id").inTable("companies").onDelete("RESTRICT");
    t.text("applicant_type").notNullable();
    t.text("company_name_ar").notNullable();
    t.text("company_name_en");
    t.text("license_number").notNullable();
    t.date("license_expires_on").notNullable();
    t.text("commercial_registration_number");
    // The office's contact mobile: AES-256-GCM + HMAC, like every phone (SPEC §8). Staff only, audited.
    t.text("contact_phone_encrypted");
    t.text("contact_phone_hash");
    t.integer("office_admin_area_id").notNullable().references("id").inTable("admin_areas").onDelete("RESTRICT");
    t.text("status").notNullable();
    // Rejection reason, or the request for more information (shown to the applicant).
    t.text("status_reason");
    t.specificType("requested_fields", "text[]");
    // Fingerprints of the requested fields when asked, so an answer must change them (hashes only).
    t.jsonb("requested_snapshot");
    t.integer("assigned_supervisor_id").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("assigned_at", { useTz: true });
    // Review clock (submission or the applicant's answer): 48 h overdue (SPEC §26).
    t.timestamp("review_started_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp("submitted_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp("answered_at", { useTz: true });
    t.integer("decided_by").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("decided_at", { useTz: true });
    t.timestamps(true, true);
    t.check("kind IN ('registration', 'renewal')", [], "agent_applications_kind");
    t.check("applicant_type IN ('company', 'individual')", [], "agent_applications_applicant_type");
    t.check(`status IN (${inList(STATUSES)})`, [], "agent_applications_status");
    t.check("kind = 'registration' OR company_id IS NOT NULL", [], "agent_applications_renewal_company");
    t.check("kind = 'renewal' OR contact_phone_hash IS NOT NULL", [], "agent_applications_contact_phone");
    t.check("(contact_phone_encrypted IS NULL) = (contact_phone_hash IS NULL)", [], "agent_applications_phone_pair");
    t.check("kind = 'renewal' OR applicant_type = 'individual' OR commercial_registration_number IS NOT NULL", [], "agent_applications_cr_number");
    t.check(
      "(status <> 'rejected' AND status <> 'info_requested') OR (status_reason IS NOT NULL AND length(btrim(status_reason)) > 0)",
      [],
      "agent_applications_status_reason",
    );
    t.check("status <> 'info_requested' OR cardinality(requested_fields) > 0", [], "agent_applications_requested_fields");
    t.check("assigned_supervisor_id IS NULL OR assigned_at IS NOT NULL", [], "agent_applications_assigned_at");
    t.index(["user_id", "created_at"]);
    t.index(["company_id"]);
    t.index(["status", "assigned_supervisor_id", "review_started_at"]);
  });
  await knex.raw(`CREATE UNIQUE INDEX agent_applications_open_registration ON agent_applications (user_id)
    WHERE kind = 'registration' AND status IN ${OPEN}`);
  await knex.raw(`CREATE UNIQUE INDEX agent_applications_open_renewal ON agent_applications (company_id)
    WHERE kind = 'renewal' AND status IN ${OPEN}`);

  await knex.schema.createTable("agent_application_documents", (t) => {
    t.increments("id");
    t.integer("application_id").notNullable().references("id").inTable("agent_applications").onDelete("RESTRICT");
    t.text("kind").notNullable();
    // Key in the private storage (server-generated; never the uploaded file name).
    t.text("storage_key").notNullable().unique();
    t.text("content_type").notNullable();
    t.integer("byte_size").notNullable();
    t.text("sha256").notNullable();
    t.integer("uploaded_by").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("uploaded_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp("removed_at", { useTz: true });
    t.integer("removed_by").references("id").inTable("users").onDelete("SET NULL");
    t.check("kind IN ('license', 'commercial_registration', 'other', 'logo')", [], "agent_documents_kind");
    t.check("content_type IN ('image/webp', 'application/pdf')", [], "agent_documents_type");
    t.check("kind <> 'logo' OR content_type = 'image/webp'", [], "agent_documents_logo_image");
    t.check("byte_size > 0", [], "agent_documents_size");
    t.index(["application_id"]);
  });
}

export async function down(knex: Knex): Promise<void> {
  const r = await knex("agent_application_documents").count({ n: "*" }).first();
  if (Number(r?.n ?? 0) > 0) throw new Error("Refusing to roll back: agent documents exist (their private files would be orphaned).");
  await knex.schema.dropTable("agent_application_documents");
  await knex.schema.dropTable("agent_applications");
  await knex.schema.alterTable("users", (t) => {
    t.dropColumn("agent_signup_at");
  });
  await knex.schema.alterTable("countries", (t) => {
    t.dropChecks(["countries_license_grace_days"]);
    t.dropColumn("license_grace_days");
  });
  await knex.raw("DROP INDEX companies_license_expiry");
  await knex.raw("DROP INDEX companies_license_number");
  await knex.schema.alterTable("companies", (t) => {
    t.dropChecks(["companies_kind"]);
    t.dropColumn("office_admin_area_id");
    t.dropColumn("license_reminded_on");
    t.dropColumn("license_verified_at");
    t.dropColumn("license_verified_by");
    t.dropColumn("license_expires_on");
    t.dropColumn("commercial_registration_number");
    t.dropColumn("kind");
  });
}
