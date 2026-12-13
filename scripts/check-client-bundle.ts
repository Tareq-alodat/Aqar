/**
 * `npm run check:client` (after `npm run build`): fails if the built browser files contain
 * server-only code, server table/env names, the dev quick login (development only, SPEC §20),
 * or any `.env` value. Prints variable names only,
 * never values. Runs in CI; see scripts/serverOnly.ts for the other guards.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parse } from "dotenv";

const root = process.cwd();
const clientDir = path.join(root, "build", "client");

/** Text markers that only server code or server-only packages contain. */
const MARKERS: Record<string, RegExp[]> = {
  jose: [/JWSSignatureVerificationFailed/, /JOSENotSupported/],
  sharp: [/libvips/, /sharp-[a-z0-9]+-[a-z0-9]+\.node/],
  knex: [/KnexTimeoutError/, /knex:client/],
  pg: [/pg-protocol/, /SCRAM-SHA-256/, /client_encoding/],
  express: [/express:router/, /x-powered-by/i],
  "server tables/columns": [/owner_phone_encrypted/, /phone_encrypted/, /password_hash/, /refresh_tokens/, /pg_try_advisory/, /aqar_strip_contacts/],
  "env names": [/DATABASE_URL/, /JWT_SECRET/, /REFRESH_TOKEN_SECRET/, /ENCRYPTION_KEY/, /PHONE_HASH_KEY/, /PIXABAY_API_KEY/, /process\.env\.[A-Z]/],
  "node builtins": [/["']node:(fs|crypto|path|child_process|net|os)["']/],
  // The panel (app/modules/identity/components/DevQuickLoginPanel.tsx) and its endpoint exist only in development builds.
  "dev quick login": [/data-dev-quick-login/, /dev\/quick-login/, /DEV_QUICK_LOGIN/, /DevQuickLogin/],
  // The UI kit page (app/kernel/routes/dev-ui.tsx, SPEC §14.10) exists only outside production builds.
  "dev ui kit": [/data-dev-ui-kit/, /data-kit-panel/, /kernel\/routes\/dev-ui/, /"dev\/ui"/],
  // The UI-3 listing parts page (app/modules/listings/routes/dev-listing-ui.tsx) likewise.
  "dev listing parts": [/data-dev-listing-ui/, /routes\/dev-listing-ui/, /"dev\/listing-ui"/],
};

/** Env values that the site sends to every browser on purpose (map styles), so not secrets. */
const PUBLIC_ENV = new Set(["MAP_STYLE_URL_LIGHT", "MAP_STYLE_URL_DARK", "NODE_ENV", "PORT", "SEED_PHOTOS", "LOG_LEVEL"]);

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : /\.(m?js|css|html|json|map|txt|webmanifest)$/.test(name) ? [p] : [];
  });
}

if (!existsSync(clientDir)) {
  console.error("build/client not found: run `npm run build` first.");
  process.exit(1);
}
// Only the production build is checked: a staging build contains the quick-login panel on purpose.
const modeFile = path.join(root, "build", "build-mode.json");
const buildMode = existsSync(modeFile) ? (JSON.parse(readFileSync(modeFile, "utf8")) as { mode?: string }).mode : undefined;
if (buildMode !== "production") {
  console.error(`check:client checks the production build, but build/build-mode.json says ${JSON.stringify(buildMode ?? null)}: run npm run build first.`);
  process.exit(1);
}
const files = listFiles(clientDir).map((f) => ({ name: path.relative(root, f).replace(/\\/g, "/"), text: readFileSync(f, "utf8") }));
const problems: string[] = [];

for (const [label, patterns] of Object.entries(MARKERS)) {
  for (const re of patterns) {
    const hits = files.filter((f) => re.test(f.text)).map((f) => f.name);
    if (hits.length) problems.push(`${label}: /${re.source}/ in ${hits.slice(0, 5).join(", ")}`);
  }
}

// Every non-trivial .env value (secrets, URLs with credentials, keys) must be absent.
let checked = 0;
for (const envFile of [".env"]) {
  const p = path.join(root, envFile);
  if (!existsSync(p)) continue;
  for (const [key, value] of Object.entries(parse(readFileSync(p)))) {
    if (PUBLIC_ENV.has(key) || value.length < 6 || /^(true|false|development|production|test|\d+)$/i.test(value)) continue;
    checked++;
    const hits = files.filter((f) => f.text.includes(value)).map((f) => f.name);
    if (hits.length) problems.push(`.env value of ${key} in ${hits.slice(0, 5).join(", ")}`);
  }
}

if (problems.length) {
  console.error(`Client bundle check failed (${files.length} files):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Client bundle check passed: ${files.length} files, ${Object.values(MARKERS).flat().length} server markers, ${checked} .env values; none found.`);
