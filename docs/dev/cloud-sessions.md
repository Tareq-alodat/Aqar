# Claude Code cloud sessions

Claude Code also runs in **cloud sessions**: Anthropic-hosted Ubuntu 24.04 VMs (4 vCPU, 16 GB RAM), configured by
the owner in claude.ai/code. This page describes what such a session needs and how work is done there. On a
developer's machine nothing here applies (the hook exits at once).

## The environment

The cloud environment is named **"Aqarest"** in claude.ai/code. Its configuration:

**Setup script** (kept in the environment's settings, outside the repo, maintained by the owner). It runs as root on Ubuntu 24.04 when the environment's image is built and must finish in under about 5 minutes so the result is cached. It:
1. installs the latest Node 24 from nodejs.org into `/opt/node24` and makes it the default: `/opt/node22` points at it, and `node`, `npm`, `npx` and `corepack` are linked into `/usr/local/bin`;
2. installs `postgresql-16-postgis-3` for the pre-installed PostgreSQL 16 (falling back to `apt.postgresql.org`), sets the port to **5433**, and adds `scram-sha-256` password auth for localhost TCP in `pg_hba.conf`;
3. installs Playwright's Chromium system libraries (`npx playwright@1 install-deps chromium`).

It starts no service. Starting PostgreSQL, creating the `aqar` role and database, `.env`, `npm ci` and the Chromium download all happen in `scripts/cloud/session-start.sh` on every session (services do not survive the cached snapshot).

**Network access:** Limited, with "Allow package managers" checked. npm, the Ubuntu archives, nodejs.org and GitHub are on the default allowlist. Additional allowed domains:

| Domain | For |
|---|---|
| `cdn.playwright.dev`, `playwright.download.prss.microsoft.com`, `playwright.azureedge.net` | the Playwright browser download |
| `tiles.openfreemap.org` | basemap styles and tiles (`check:dev-hydration`, the e2e journeys) |
| `apt.postgresql.org`, `www.postgresql.org` | fallback PostGIS source, used only if Ubuntu's package fails |

Nothing else is reachable or needed: Pixabay and Openverse (seeds use placeholders), payment, e-mail and WhatsApp providers, and the staging server are not on the list.

**Environment variables:**
- `BASH_DEFAULT_TIMEOUT_MS=600000`
- `BASH_MAX_TIMEOUT_MS=1800000`
- `SEED_PHOTOS=placeholder`

The platform also sets `CLAUDE_CODE_REMOTE=true` and `CLAUDE_PROJECT_DIR`. **No secrets:** the hook generates throwaway keys in `.env`. No real secret ever goes into the environment (no production or staging keys, no Cloudflare token, no SSH key, no provider credentials).

## What the hook does

`.claude/settings.json` runs `scripts/cloud/session-start.sh` on every session start and resume (timeout 15 min).
The script is idempotent and quiet (details in `tmp/cloud-session.log`) and always exits 0; each failure is printed,
then one summary line, e.g.

```
cloud session ready: node v24.11.0, postgres 16 + postgis on 5433, .env ok, deps ok, chromium ok
```

1. **Outside a cloud session** (`CLAUDE_CODE_REMOTE` is not `true`) it exits 0 immediately and touches nothing
   (unit test `scripts/cloud/sessionStart.test.ts`).
2. **Node:** warns "Node 24 missing: check the environment's setup script" if `node -v` is not v24.x.
3. **PostgreSQL:** `service postgresql start`, waits up to 30 s for `pg_isready -h localhost -p 5433`, then (as the
   `postgres` user) creates the role `aqar` (`LOGIN SUPERUSER PASSWORD 'aqar'`, a throwaway local database matching
   `.env.example`) and the database `aqar` if missing, and enables PostGIS in it. The test databases are created by
   the test and e2e setups themselves.
4. **`.env`:** if missing, created as CI does it: a copy of `.env.example` with generated `JWT_SECRET`,
   `REFRESH_TOKEN_SECRET`, `ENCRYPTION_KEY` and `PHONE_HASH_KEY` (`crypto.randomBytes(32)`, base64) and
   `SEED_PHOTOS=placeholder`. An existing `.env` is never overwritten; keys are never printed.
5. **Dependencies:** `npm ci` only when `package-lock.json` or the script changed since the last successful install
   (sha256 stamp in `node_modules/.cloud-install.sha256`, removed before installing so a failed install is retried).
6. **Playwright:** `npx playwright install chromium` (no `--with-deps`) when the repo's Playwright version has no
   chromium yet; a failure is a warning.

## Running the checks in the cloud

The same commands as locally (CLAUDE.md "Commands"), in the same order, **one heavy job at a time** (a test
suite, a build, Playwright or the snapshot). With 16 GB the low-memory variants are not needed:

1. `npm run typecheck` and `npm run lint`
2. `npm test`
3. `npm run test:db` (one worker by design: one database)
4. migrations up/down/up when a PR adds one
5. `npm run check:architecture`
6. the before/after snapshot for move PRs: `npx tsx scripts/architecture/snapshot.ts --out <dir> [--root <checkout>]`, then `--compare`
7. `npm run build` and `npm run check:client` (and `npm run build:staging` / `npm run check:dev-hydration` where relevant)
8. `npm run test:e2e` (Playwright, from the checkout itself, not a linked worktree)

Long output still goes to `tmp/` (git-ignored), and only summaries are reported. Database URLs are those of
`.env.example` (`localhost:5433`, user `aqar`).

## If something fails

- **"Node 24 missing"**: the setup script didn't run or failed. Edit or re-save the environment in claude.ai/code to rebuild the cache.
- **"postgres not ready"** (or `NOT READY` in the summary): run `service postgresql start`, then `pg_isready -h localhost -p 5433`. The details are in `tmp/cloud-session.log`.
- **A blocked download** (host not allowed): the owner must add the domain to the environment's allowed domains.
- **Never work around the network allowlist** (no mirrors, proxies or alternative hosts). Report the blocked host instead.

## Working rules

- Cloud sessions **push branches and open PRs exactly like local ones**: one PR at a time, on its own branch,
  **never merge**, CI checked, and the same PR report format (what changed, the snapshot where relevant, the check
  results table, the staging note).
- **The staging server and its secrets are never touched from a cloud session**: no SSH, no deploy scripts, no
  Cloudflare, no reading or writing `/etc/aqar/*`. Staging updates itself from `main` after a merge.
- The rules of CLAUDE.md apply unchanged (privacy, neutrality, free software only, i18n, RTL).
