import type { Knex } from "knex";

/**
 * Phones from every country (SPEC §8.1, §13): `aqar_strip_contacts` also removes the Gulf's 8-digit local mobiles
 * (9876 5432) from the search index, like the TypeScript detector (app/modules/listings/contactDetails.ts). The function is
 * replaced with the current patterns and every listing's search columns are rebuilt (updated_at untouched).
 * Down restores the patterns of migration 20261128000400_text_search.
 */

/** Snapshot of `contactPatternsForSql()` for this migration — migrations stay frozen. */
const CONTACT_PATTERNS: string[] = [
  "(^|[^a-z0-9_ء-يٱ-ۓ])([a-z0-9._%+-]+@[a-z0-9-]+(\\.[a-z0-9-]+)*\\.[a-z]{2,})([^a-z0-9_ء-يٱ-ۓ]|$)",
  "(^|[^a-z0-9_ء-يٱ-ۓ])((https{0,1}://|www\\.)\\S+|[a-z0-9-]+(\\.[a-z0-9-]+)*\\.(com|net|org|info|biz|io|me|co|jo|sa|kw|ae|app|link|ly|site|online|store|shop)(/\\S*){0,1})([^a-z0-9_ء-يٱ-ۓ]|$)",
  "(^|[^a-z0-9_ء-يٱ-ۓ])(\\+ {0,1}[0-9]([ .()_–—-]{0,2}[0-9]){7,14}|[0-9]([ .()_–—-]{0,2}[0-9]){8,14}|[3-9]( {0,1}[0-9]){7})([^a-z0-9_ء-يٱ-ۓ]|$)",
  "(^|[^a-z0-9_ء-يٱ-ۓ])(@[a-z0-9_.]{2,30})([^a-z0-9_ء-يٱ-ۓ]|$)",
  "(^|[^a-z0-9_ء-يٱ-ۓ])(((ال|[وفبلك]ال|عال|[وفبلع]){0,1}(وا{0,1}تس( {0,1}ا{0,1}ب){0,1}|تي{0,1}لي{0,1}[غجكق]رام|ان{0,1}ست{0,1}[غجقك]رام|انستا|فيس( {0,1}بوك){0,1})|whats {0,1}app|whatsap|watsapp|telegram|instagram|insta|facebook|fb)( {0,2}: {0,2}@{0,1}[a-z0-9_.]{3,30}| {1,2}@[a-z0-9_.]{2,30}){0,1})([^a-z0-9_ء-يٱ-ۓ]|$)"
];

/** The phone pattern before this migration (the other four are unchanged). */
const PREVIOUS_PHONE = "(^|[^a-z0-9_ء-يٱ-ۓ])(\\+ {0,1}[0-9]([ .()_–—-]{0,2}[0-9]){7,14}|[0-9]([ .()_–—-]{0,2}[0-9]){8,14})([^a-z0-9_ء-يٱ-ۓ]|$)";

const sqlString = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function createStripFunction(knex: Knex, patterns: string[]): Promise<void> {
  const replacements = patterns.map((p) => `      t := regexp_replace(t, ${sqlString(p)}, ' ', 'g');`).join("\n");
  await knex.raw(`
    CREATE OR REPLACE FUNCTION aqar_strip_contacts(t text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $f$
    DECLARE
      prev text;
      rounds int := 0;
    BEGIN
      LOOP
        prev := t;
${replacements}
        rounds := rounds + 1;
        EXIT WHEN t = prev OR rounds >= 5;
      END LOOP;
      RETURN t;
    END
    $f$
  `);
  // Rebuild the search columns (the trigger reads the function) without touching updated_at.
  await knex.raw("ALTER TABLE properties DISABLE TRIGGER properties_updated_at");
  await knex.raw("UPDATE properties SET admin_area_id = admin_area_id");
  await knex.raw("ALTER TABLE properties ENABLE TRIGGER properties_updated_at");
}

export async function up(knex: Knex): Promise<void> {
  await createStripFunction(knex, CONTACT_PATTERNS);
}

export async function down(knex: Knex): Promise<void> {
  await createStripFunction(knex, CONTACT_PATTERNS.map((p, i) => (i === 2 ? PREVIOUS_PHONE : p)));
}
