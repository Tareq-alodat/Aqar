/**
 * Before/after snapshot for the M-arch move PRs (docs/architecture/modules.md §7): "no behaviour change" made
 * visible. It recreates its own database (aqar_snapshot_test on DATABASE_URL_TEST's server), seeds it with the
 * test seed, runs the app in this process (dev build, quick login on localhost), and records a fixed set of API
 * responses and loader data (React Router `.data` requests). Timestamps and the random building-group ids are replaced by a placeholder, then
 * each body is hashed.
 *
 *   npx tsx scripts/architecture/snapshot.ts --out <dir> [--root <checkout>]   # record (root: another checkout)
 *   npx tsx scripts/architecture/snapshot.ts --compare <dirA> <dirB>          # Markdown table for the PR
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

interface Entry {
  name: string;
  status: number;
  bytes: number;
  sha256: string;
}

const TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g;
/** Waiting times and "now"-relative numbers move with the clock: normalised like timestamps. */
const VOLATILE = /"(waitingHours|waitingMinutes|ageHours|hoursWaiting)":\s*\d+/g;
/** Building-group ids (`location_groups.id`, SPEC §4.3) are random UUIDs created when the test seed runs: masked, so two runs of the same code agree. */
const GROUP_ID = /"(group_id|groupId)":\s*"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"/g;
const normalise = (body: string) => body.replace(TIMESTAMP, "<ts>").replace(VOLATILE, '"$1":<n>').replace(GROUP_ID, '"$1":"<uuid>"');

async function record(out: string, root: string) {
  process.chdir(root);
  const base = process.env.DATABASE_URL_TEST;
  if (!base) throw new Error("DATABASE_URL_TEST is not set");
  const url = new URL(base);
  url.pathname = "/aqar_snapshot_test";
  process.env.UPLOAD_DIR = path.join(tmpdir(), "aqar-snapshot-uploads");
  process.env.PRIVATE_UPLOAD_DIR = path.join(tmpdir(), "aqar-snapshot-private");
  process.env.SEED_PHOTOS = "placeholder";

  // The first path that exists in this checkout (files move during M-arch; the "before" side has the old ones).
  const imp = <T>(...rels: string[]) => {
    const rel = rels.find((r) => existsSync(path.join(root, r))) ?? rels[0]!;
    return import(pathToFileURL(path.join(root, rel)).href) as Promise<T>;
  };
  const { default: knexFactory } = await import("knex");
  const { default: config } = await imp<{ default: Record<string, unknown> }>("knexfile.ts");
  const { seed, TEST_SEED } = await imp<{ seed: (db: unknown, o: unknown) => Promise<void>; TEST_SEED: unknown }>("server/db/seeds/01_dev_data.ts");
  const { createServer } = await imp<{ createServer: (o: Record<string, unknown>) => Promise<{ app: unknown; close(): Promise<void> }> }>("server/app/createServer.ts", "server/createServer.ts");
  const { requireSecrets } = await imp<{ requireSecrets: () => unknown }>("server/kernel/env.ts", "server/env.ts");
  const { default: request } = await import("supertest");

  const admin = new URL(url);
  admin.pathname = "/postgres";
  const server = knexFactory({ client: "pg", connection: admin.toString(), pool: { min: 0, max: 1 } });
  await server.raw('DROP DATABASE IF EXISTS "aqar_snapshot_test" WITH (FORCE)');
  await server.raw('CREATE DATABASE "aqar_snapshot_test"');
  await server.destroy();
  const db = knexFactory({ ...config, connection: url.toString(), pool: { min: 0, max: 4 } });
  await db.migrate.latest();
  await seed(db, TEST_SEED);

  // Fixed keys, so nothing random reaches a response.
  const key = (n: number) => Buffer.alloc(32, n);
  const app = await createServer({
    isProduction: false,
    port: 3989,
    publicBaseUrl: "http://localhost:3989",
    uploadDir: process.env.UPLOAD_DIR,
    privateUploadDir: process.env.PRIVATE_UPLOAD_DIR,
    db,
    authSecrets: { jwtSecret: key(1), refreshTokenSecret: key(2) },
    phoneSecrets: requireSecrets,
    hmr: false,
    logRequests: false,
    devQuickLogin: true,
  });
  const agent = () => request(app.app as never);
  const login = async (email: string) => {
    const id = (await db("users").where({ email }).first("id")).id as number;
    const res = await agent().post("/api/v1/dev/quick-login").set("Origin", "http://localhost:3989").send({ userId: id });
    return ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
  };
  const listing = await db("properties").where({ status: "published" }).orderBy("id").first("id", "slug");
  const pending = await db("properties").where({ status: "pending" }).orderBy("id").first("id");
  const returned = await db("properties").where({ status: "returned" }).orderBy("id").first("id");
  const admin1 = await login("admin@aqar.test");
  const owner1 = await login("owner1@aqar.test");
  const bbox = "35.7,31.85,36.05,32.1";

  const cases: Array<[string, string, string | null]> = [
    ["api map points (Amman view)", `/api/v1/map/points?country=JO&bbox=${bbox}`, null],
    ["api listings page 1", `/api/v1/listings?country=JO&bbox=${bbox}&lang=en&sort=newest&page=1`, null],
    ["api text search", `/api/v1/listings?country=JO&q=${encodeURIComponent("شقة")}&lang=ar&page=1`, null],
    ["api areas tree", "/api/v1/areas/tree?country=JO", null],
    ["api areas at (Ajloun)", "/api/v1/areas/at?country=JO&lng=35.74696&lat=32.34148&z=9", null],
    ["api areas suggest", `/api/v1/areas/suggest?country=JO&q=${encodeURIComponent("عبدون")}`, null],
    ["api listing detail", `/api/v1/listings/${listing.id}?lang=en`, null],
    ["api auth me (owner)", "/api/v1/auth/me", owner1],
    ["api my returned listing (owner)", `/api/v1/my/listings/${returned.id}`, owner1],
    ["api my notifications (owner)", "/api/v1/my/notifications", owner1],
    ["api backoffice queue (admin)", "/api/v1/backoffice/listings?queue=all", admin1],
    ["api backoffice review (admin)", `/api/v1/backoffice/listings/${pending.id}`, admin1],
    ["api backoffice supervisors (admin)", "/api/v1/backoffice/supervisors", admin1],
    ["loader map (en)", "/en/jo/map.data", null],
    ["loader listing page (ar)", `/ar/property/${listing.id}-${listing.slug}.data`, null],
    ["loader login (en)", "/en/login.data", null],
    ["loader backoffice queue (admin)", "/en/backoffice/listings.data", admin1],
    ["loader account notifications (owner)", "/ar/account/notifications.data", owner1],
  ];
  mkdirSync(out, { recursive: true });
  const entries: Entry[] = [];
  for (const [name, p, cookie] of cases) {
    const r = agent().get(p);
    if (cookie) r.set("Cookie", cookie);
    const res = await r;
    const body = normalise(res.text ?? "");
    writeFileSync(path.join(out, `${name.replace(/[^a-z0-9]+/gi, "-")}.txt`), body);
    entries.push({ name, status: res.status, bytes: body.length, sha256: createHash("sha256").update(body).digest("hex").slice(0, 16) });
  }
  writeFileSync(path.join(out, "snapshot.json"), `${JSON.stringify(entries, null, 2)}\n`);
  await app.close();
  await db.destroy();
  for (const e of entries) console.log(`${e.status} ${e.sha256} ${e.bytes.toString().padStart(7)}  ${e.name}`);
}

function compare(a: string, b: string) {
  const load = (d: string) => JSON.parse(readFileSync(path.join(d, "snapshot.json"), "utf8")) as Entry[];
  const before = new Map(load(a).map((e) => [e.name, e]));
  const after = load(b);
  console.log("| Response | Status | SHA-256 (normalised) | Bytes | Same |\n|---|---|---|---|---|");
  let same = 0;
  for (const e of after) {
    const x = before.get(e.name);
    const ok = x !== undefined && x.sha256 === e.sha256 && x.status === e.status;
    if (ok) same++;
    console.log(`| ${e.name} | ${x?.status ?? "—"} → ${e.status} | \`${x?.sha256 ?? "—"}\` → \`${e.sha256}\` | ${x?.bytes ?? "—"} → ${e.bytes} | ${ok ? "yes" : "**no**"} |`);
  }
  console.log(`\n${same}/${after.length} identical.`);
  if (same !== after.length) process.exitCode = 1;
}

const args = process.argv.slice(2);
if (args[0] === "--compare") compare(args[1]!, args[2]!);
else {
  const out = args[args.indexOf("--out") + 1];
  if (!args.includes("--out") || !out) throw new Error("usage: snapshot.ts --out <dir> [--root <checkout>] | --compare <a> <b>");
  const root = args.includes("--root") ? path.resolve(args[args.indexOf("--root") + 1]!) : process.cwd();
  record(path.resolve(out), root)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
