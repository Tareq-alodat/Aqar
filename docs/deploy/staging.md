# Staging server

A permanent copy of AQAR for testing, at the staging host (e.g. `https://staging.<domain>`). It updates itself after every merge to `main`. Anyone the Cloudflare Access policy lets in can test from any device, using the dev quick login. **Every visitor is treated as untrusted**: demo data only, no real phone numbers, no outgoing messages.

The scripts in `deploy/` are written for reuse: milestone 16 runs them for production with `deploy/config/production.env` (`APP_ENV=production`, `npm run build`, `ALLOW_SEED=false`, no quick login).

## What runs where

| Piece | Where | Notes |
|---|---|---|
| VM | Oracle Cloud Always Free, Ubuntu 24.04 ARM64 (2 OCPU, 12 GB, 96 GB) | Security updates daily (`unattended-upgrades`); never a release upgrade |
| Inbound | **SSH only** (key-only, `fail2ban`) | Oracle's iptables rules (`netfilter-persistent`); `setup-server.sh` checks them and stops if 80/443/3000 are open |
| Web traffic | **Cloudflare tunnel** `cloudflared` (systemd service, token in `/etc/cloudflared/token`, root only) → `http://localhost:3000` | The public host has "Protect with Access" on. No port is opened on the VM |
| App | `aqar.service` → `node --import tsx server/index.ts` in `/opt/aqar/current` (a symlink to `/opt/aqar/releases/<time>-<sha>`) | User `aqar`; `NODE_ENV=production`, `APP_ENV=staging`; the **staging build** (`npm run build:staging`) |
| Settings | `/etc/aqar/aqar.env` (secrets, **root 600**, generated on the server) and `/etc/aqar/site.conf` (host, Access team and AUD, admin emails; root 600) | Never in the repo; the committed `deploy/config/staging.env` has no secrets and no personal data |
| Data | `/var/lib/aqar/uploads`, `/var/lib/aqar/private-uploads` (700), `/var/lib/aqar/seed-cache` | Outside the app folder |
| Database | PostgreSQL 16 + PostGIS + `pg_trgm` on localhost | Roles: `aqar_owner` (owns the schema, runs migrations and the seed) and `aqar_app` (the app: no `UPDATE`/`DELETE`/`TRUNCATE` on the append-only tables, nothing on knex's tables) |
| Timers | `aqar-deploy.timer` (2 min), `aqar-backup.timer` (03:30 UTC), `aqar-parity.timer` (hourly, the listings contract check below), `aqar-reseed.timer` (04:00 UTC, **off** unless `NIGHTLY_RESEED=true`) | |
| Logs | `/var/log/aqar/deploy.log` (deploys, reseeds, backups), `journalctl -u aqar` (the app), `journalctl -u cloudflared` | |
| Backups | `/var/backups/aqar` (root 700): `db-<time>.dump`, `files-<time>.tar.gz`, 7 days | Off-server copies: milestone 16 |

**PostgreSQL memory:** `shared_buffers = 3GB` (about 25 % of RAM) with `effective_cache_size = 8GB`, `work_mem = 16MB`, `maintenance_work_mem = 512MB`, `max_connections = 50`. Oracle reclaims Always Free VMs that stay idle (CPU, network and memory all under 20 % for 7 days). Shared buffers count as used once PostgreSQL has touched them, so a warm database keeps memory use above that line. The CPU of a quiet test server stays low, so don't rely on CPU.

## How staging is protected

1. **Cloudflare Access** in front of the whole host (policy "Testers": anyone who verifies an email; login by one-time PIN).
2. **The app checks it again.** Every request needs a valid `Cf-Access-Jwt-Assertion`: signed by the team's keys (`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`), with the application's AUD, the team as issuer, and not expired. Otherwise it gets **403**. Only `GET /api/v1/health` from the VM itself (not through the tunnel) is exempt, for the deploy's health check.
3. **Quick login on staging** works only when all of these hold:
   - `APP_ENV=staging`;
   - `DEV_QUICK_LOGIN=true`;
   - the request's host is `STAGING_HOST`;
   - the Access JWT is valid.

   Each login is audited (`dev_quick_login`) with the tester's Access email. **The super_admin demo account** is listed and usable only for the emails in `STAGING_ADMIN_EMAILS` (case-insensitive); everyone else gets the other demo accounts.
4. **Never production:**
   - With `APP_ENV=production` the server refuses `DEV_QUICK_LOGIN=true`.
   - A staging build (`build/build-mode.json` = `staging`) refuses to start as production, and the reverse.
   - The production build has no panel code (`npm run check:client`).
5. **Testers are untrusted:**
   - a thin banner strip "نسخة تجريبية — بيانات وهمية / Test version — demo data" in the normal flow above the header (24 px, never over it; the full-height pages subtract it with `--aqar-banner-h`, SPEC §14.7);
   - `X-Robots-Tag: noindex, nofollow` on every response, `robots.txt` disallows everything;
   - **demo phone numbers only** (`079 000 XXXX`, the seeded range): any other number is refused wherever a phone is entered, and call/WhatsApp buttons are disabled with a note. Jordan publishes no fictitious range, so this block is a convention; the disabled buttons make sure nobody is called;
   - no email or WhatsApp provider may be configured (the server refuses to start), so notifications are in-app only;
   - uploads keep the normal image rules plus a total quota (`UPLOAD_QUOTA_MB`, 5,000 MB), with a warning in the app log at 80 % and `507 storage_quota_exceeded` past it.
6. **Turning Cloudflare Access off (explicit, reversible opt-out): `STAGING_REQUIRE_ACCESS=false`.** The default (unset or `true`) is everything above: the Access settings are required at startup and every request needs a valid Access JWT. With `STAGING_REQUIRE_ACCESS=false`:
   - **the whole staging host, the dev quick-login panel and the demo back office are reachable by anyone with the link, with no login at all.** The quick login offers every demo account, **the super_admin included**, to anyone on `STAGING_HOST`; `STAGING_ADMIN_EMAILS` no longer matters;
   - the app does not check Access JWTs at all (no gate is mounted), and `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` are not required at startup. `STAGING_HOST` and `PUBLIC_BASE_URL=https://<STAGING_HOST>` still are, and the quick login still works only on that host;
   - each quick login is still audited (`dev_quick_login`), with the reason `Cloudflare Access: disabled` instead of an email, so the audit trail shows it was an open-access login, not a verified tester;
   - the server logs a warning at startup. Everything in point 5 (banner, noindex, demo phones only, no email/WhatsApp, upload quota) stays.

   Also remove or bypass the Cloudflare Access application for the host in the Zero Trust dashboard, or Cloudflare's edge keeps asking for a login. **Turn it back on (the default) as soon as open access is no longer needed.**

   To switch it, either:
   - add `STAGING_REQUIRE_ACCESS="false"` to `/etc/aqar/site.conf` (or the config env file passed to the setup) and run `sudo deploy/setup-server.sh deploy/config/staging.env` again; `--access-team` / `--access-aud` are then not needed. The setup writes the value into `/etc/aqar/aqar.env` and keeps the line when it rewrites `site.conf`; or
   - for a quick change, edit `STAGING_REQUIRE_ACCESS="false"` in `/etc/aqar/aqar.env` (the file the service reads) and `sudo systemctl restart aqar`. The next setup run rewrites it from the config and `site.conf`, so set it there too to keep it.

   To turn Access back on: delete the line (or set `"true"`) in the same places, make sure the Access values are set (`--access-team` / `--access-aud`), re-enable the Access application, and restart `aqar`.

## First setup (once; already done for the current VM)

Copy the `deploy/` folder to the VM (or clone the repo), then:

```bash
sudo deploy/setup-server.sh deploy/config/staging.env \
  --host staging.<domain> --access-team <team>.cloudflareaccess.com \
  --access-aud <Access application AUD> --admin-emails "<your email>"
sudo /opt/aqar/bin/deploy.sh          # first deploy: build, migrate, seed, start
```

**What `setup-server.sh` does** (idempotent: it adds what is missing and never replaces existing secrets):
- updates within 24.04 and turns on daily security updates;
- SSH key-only, fail2ban, and a check of the firewall;
- Node 24 from nodejs.org, checked against its SHA-256;
- PostgreSQL 16 + PostGIS with the tuning above, the two roles and the database;
- the `aqar` user and folders;
- `/etc/aqar/aqar.env` with **new** secrets;
- the systemd units and timers.

**cloudflared** is installed separately: `cloudflared service install` with the tunnel token, stored in `/etc/cloudflared/token` (root 600) and passed with `--token-file`. Never put the token in the repo, a script or a log. The setup only checks that the service is running.

## Deploys

- **Automatic:** `aqar-deploy.timer` runs `deploy.sh` every 2 minutes. It fetches `origin/main` over HTTPS (public repo; no secret in GitHub). On a new commit:
  1. it exports the commit into a new release folder;
  2. `npm ci` (with dev dependencies), `npm run build:staging`;
  3. migrations as `aqar_owner`, then the runtime role's privileges;
  4. it switches `/opt/aqar/current` and restarts `aqar`;
  5. it checks `/api/v1/health` (90 s).
  - If the health check fails, **the previous release is put back** and restarted. Migrations are forward-only and stay applied.
  - A failure before the switch (install, build, migration) leaves the running release untouched.
  - Every step is logged to `/var/log/aqar/deploy.log`. The newest 3 releases are kept.
- **By hand:** `sudo /opt/aqar/bin/deploy.sh` (only if `main` changed) or `--force` (rebuild the current commit), or from GitHub without SSH (see [Run actions from GitHub](#run-actions-from-github-no-ssh-session)).
- **Another branch** (e.g. to try a PR before merging): add `BRANCH="<branch>"` to `/etc/aqar/site.conf`. `deploy.sh` follows it only **until it is merged into `main` or deleted**; then it removes the line and follows `main` again on its own (logged). You can also remove the line by hand.
- **Seeding** happens only on the first install, or with `reseed.sh`.

## Run actions from GitHub (no SSH session)

The **Staging action** workflow (`.github/workflows/staging-action.yml`) runs one of five fixed actions on the server, started by hand from GitHub (web or the mobile app: **Actions → Staging action → Run workflow**, branch `main`):

| Action | Runs | Notes |
|---|---|---|
| `status` | read-only summary | running release and commit, services, health, `parity.json`, timers, the last 20 deploy-log lines |
| `deploy` | `deploy.sh` | deploys `main` only if it changed |
| `deploy-force` | `deploy.sh --force` | rebuilds and redeploys the current commit (5–15 min) |
| `parity` | `parity.sh` | the listings contract check |
| `backup` | `backup.sh` | a backup now, the same as the nightly `aqar-backup.timer` (`db-<time>.dump` + `files-<time>.tar.gz` in `/var/backups/aqar`, kept 7 days); the log shows the file names and sizes. Take one before a deploy with a migration that is hard to undo (e.g. OR-0c PR 4, PR 5a). Restore: "Restore a backup" below |

**How it is restricted:**
- The workflow takes only a choice from that list; there is no free-text input and no way to send a command.
- On the server the key belongs to its own user, `aqar-ci`, in `authorized_keys` with `restrict,command="/opt/aqar/bin/ci-ssh-command.sh"`: no shell, no port forwarding, no pty. Whatever the client sends arrives as `SSH_ORIGINAL_COMMAND`, and only the five names pass. Each runs `sudo -n /opt/aqar/bin/ci-action.sh <action>`, and `/etc/sudoers.d/aqar-ci` allows exactly those five lines. The `authorized_keys` file and its folder are root's, so the account can't change them.
- Deploys, the parity check and backups run in their own systemd unit (`systemd-run`), so they finish even if the connection drops. A forced deploy waits for a running timer deploy (up to 20 minutes) instead of skipping.
- The repository is public, so the workflow's log is public: `ci-action.sh` prints only the deploy scripts' own log lines (cut to 300 characters), never npm or build output, env files or site values. The host is a secret, so GitHub masks it.
- The secrets live in the GitHub **environment** `staging`, which only `main` may use; the job also refuses any other branch.

**A new action** (like `backup`) works about 2 minutes after the deploy that brings it: that deploy copies in the new `ci-ssh-command.sh` and `ci-action.sh`, and the next timer run of the new `deploy.sh` adds its sudo line. Until then it answers `not allowed` or a sudo error, which is harmless; run it again.

**How the key gets onto the server:** the **public** key is committed as `deploy/config/ci-staging.pub` (one `ssh-ed25519` line; public keys are not secrets). `deploy.sh` checks it on every run (every 2 minutes) and installs or updates the `aqar-ci` user, `authorized_keys` and the sudo rules (`install_ci_access` in `deploy/lib.sh`; `setup-server.sh` does the same). On a server that runs an older `deploy.sh`, the deploy that brings this change copies in the new scripts, and the next timer run (≤ 2 minutes later) installs the access. **To revoke:** delete the file (or empty it) and merge; the access is removed on the next run. To rotate: replace the line, merge, and update the secret.

**One-time setup:**
1. Create an ed25519 key pair for this purpose only (no passphrase), e.g. `ssh-keygen -t ed25519 -N "" -C "aqar-ci staging" -f aqar-ci`, or on a phone with Termius (Keychain → Generate key → Ed25519) or Termux (`pkg install openssh`, then the same command).
2. GitHub → repository **Settings → Environments → New environment** `staging`. Under **Deployment branches and tags** choose **Selected branches and tags** and add `main`. Optionally add yourself under **Required reviewers** for one more click before each run.
3. In that environment add the **secrets**:
   - `STAGING_SSH_HOST`: the VM's public IP or SSH host name;
   - `STAGING_SSH_KEY`: the whole **private** key, from `-----BEGIN OPENSSH PRIVATE KEY-----` to the `END` line;
   - `STAGING_SSH_PORT` (optional, default 22);
   - `STAGING_SSH_HOST_KEY` (recommended): the server's host key, `ssh-ed25519 AAAA…` (on the VM: `cut -d' ' -f1-2 /etc/ssh/ssh_host_ed25519_key.pub`). Until it is set, the workflow takes the key on first use and prints it as a warning in the run, to be copied into the secret. A wrong server could only show fake output: the key signs in without a password, and the signature can't be replayed to the real server.
4. Commit the **public** key line as `deploy/config/ci-staging.pub` and merge. A few minutes later run the workflow with `status`.

The private key never goes into the repository, a chat or a log; delete any copy outside GitHub's secret once it is saved there (or keep it only in a password manager).

## Reseed (reset to the demo data)

```bash
sudo /opt/aqar/bin/reseed.sh --yes
```

It stops the app, drops and recreates the database (extensions, migrations), empties the two upload folders, runs the seed (with the test markets of `SEED_MARKETS` in `deploy/config/staging.env`: Kuwait, Egypt and Germany, 1,000 synthetic listings each, switched on in the staging database only) (photos from Openverse or placeholders; no Pixabay key on staging) and starts the app. It takes ~5–10 minutes, and testers' data is gone.

**Nightly reseed:** set `NIGHTLY_RESEED=true` in `deploy/config/staging.env` (or `/opt/aqar/bin/config.env`) and run `setup-server.sh` again, which enables `aqar-reseed.timer` at 04:00 UTC. Set it to `false` to turn it off.

The owner role may set `session_replication_role` on staging only (`GRANT SET ON PARAMETER`): the seed empties the append-only tables with it. Production never gets this grant.

## Listings contract check (OR-0c PR 4; the OR-0a parity check before it)

Since OR-0c PR 4 a listing and its property are two rows with their own ids, nothing copies one into the other, and every listing-level table has `listing_id` written by its module (SPEC §40.1a). `parity.sh` runs `npm run listings:parity` (alias `listings:contract`) in the running release (read-only, runtime role) and checks the split: every listing has its property and every property a listing; `listing_id` is set and names a listing of that `property_id` on every table that has both (11 today); and the schema is in place (`properties` has none of the offer columns dropped in OR-0c PR 5a, `listings_id_seq` ahead of every listing id, the old copying trigger gone). Until PR 5a it checked instead that nothing wrote the frozen offer columns (`listing_contract`, trigger `properties_offer_frozen`). The script, the timer, the unit, the `parity:` log prefix and the status file kept their names, so nothing on the server changes with PR 4.

- **When:** `aqar-parity.timer` every hour, and once after every deploy. `setup-server.sh` installs and enables the timer. On a server set up before it, `deploy.sh` installs the units only from the deploy **after** the one that brings them, because a running deploy uses the `deploy.sh` copied in by the previous one; install them by hand to have them sooner (staging: installed by hand on 2026-12-16).
- **On a problem:** an `ERROR MISMATCH` line with the JSON report in `/var/log/aqar/deploy.log`, and the unit fails, so it shows in `systemctl --failed` and `journalctl -u aqar-parity -p err`. The deploy is not rolled back automatically (see "Rolling back OR-0c PR 4" below).
- **Status file:** every run also writes `/var/lib/aqar/status/parity.json` (result `ok` / `mismatch` / `error`, the time, and the counts only: properties, listings, tables, listing/property problems and `listing_id` rows, plus the check's name `listings_contract`; no row ids, no messages), and links the running release's `.status` to that folder. The super_admin's **System status** card on the back-office home reads it (SPEC §9, "Last listings contract check"); writing it never changes the script's log lines or exit code. `deploy.sh` also writes the commit and the switch time into the release (`.deploy-info.json`) and creates the `.status` link, and the database grants give the runtime role SELECT on `knex_migrations` for the card's "latest migration".
- **By hand:**

```bash
sudo /opt/aqar/bin/parity.sh                                   # logs the result and writes status/parity.json; exit 1 on a problem
grep 'parity:' /var/log/aqar/deploy.log | tail -n 5
systemctl list-timers aqar-parity.timer
```

### Before deploying OR-0c PR 4: a backup

PR 4's migration (`20261225000100_listings_own_ids`) gives listings their own ids. Its `down` can undo it only while every property still has exactly one listing, so take a fresh backup right before the deploy and keep it until the 24 hours of clean checks have passed:

```bash
sudo systemctl stop aqar-deploy.timer                  # no deploy starts while the backup runs
sudo /opt/aqar/bin/backup.sh                           # pg_dump -Fc + files tarball in /var/backups/aqar (logged as "backup:")
sudo ls -lt /var/backups/aqar | head -n 3              # note the db-<time>.dump name
sudo /opt/aqar/bin/deploy.sh --force                   # deploys main with PR 4, runs the contract check once
sudo systemctl start aqar-deploy.timer
```

### Rolling back OR-0c PR 4

The old code writes the offer to `properties`, which PR 4's trigger refuses, so **code and migration go back together**; `deploy.sh`'s own rollback on a failed health check puts back only the code (migrations stay applied), so after such a rollback follow these steps too.

1. Stop deploys: `sudo systemctl stop aqar-deploy.timer`.
2. **If no listing was created since the deploy** (the migration's `down` checks this and refuses with counts otherwise): run the migration down from the PR 4 release, then deploy the commit before PR 4 (as a temporary branch, `BRANCH=` in `/etc/aqar/site.conf`, or a revert PR merged into main):

```bash
sudo bash -c 'set -a; . /etc/aqar/aqar.env; set +a; export DATABASE_URL="$DATABASE_URL_OWNER" HOME=/var/lib/aqar; runuser -u aqar -- env -C "$(readlink -f /opt/aqar/current)" npx tsx node_modules/knex/bin/cli.js --knexfile knexfile.ts migrate:down 20261225000100_listings_own_ids.ts'
# (if deploy.sh already switched current back to the old release, use the PR 4 folder instead: ls -1dt /opt/aqar/releases/*/ | head -n 1)
# then deploy the commit before PR 4, and check:
sudo /opt/aqar/bin/parity.sh        # the old parity check of that commit: expect "listings parity OK"
```

3. **Otherwise** (the `down` refused): restore the backup taken before the deploy ("Restore a backup" below), with the commit before PR 4 deployed. Anything created on staging after the backup is lost (staging data only).
4. Start deploys again: `sudo systemctl start aqar-deploy.timer`.

### OR-0c PR 5a: a backup, and rolling back

PR 5a's migration (`20261227000100_properties_drop_offer_columns`) drops the frozen offer columns of `properties`. Take a backup right before the deploy, as for PR 4. Its `up` refuses (counts only, nothing changed) if a property created after PR 4 holds an offer value or a property with offer values has no listing: then nothing is deployed until the cause is found. Its `down` never refuses: it adds the columns back empty with PR 4's checks, indexes and freeze trigger. The code before PR 5a expects that trigger and `listing_contract` in its contract check, so **code and migration go back together**: run the migration down from the PR 5a release, then deploy the commit before PR 5a, and run `sudo /opt/aqar/bin/parity.sh`.

## Logs and status

```bash
sudo tail -n 50 /var/log/aqar/deploy.log      # deploys, reseeds, backups
sudo journalctl -u aqar -n 100 --no-pager      # the app (startup checks, errors, quota warning)
systemctl list-timers 'aqar-*'                 # next deploy check, backup, reseed
systemctl status aqar cloudflared
curl -s http://127.0.0.1:3000/api/v1/health    # on the VM only
```

## Restore a backup

```bash
sudo systemctl stop aqar-deploy.timer aqar
sudo -u postgres psql -c "DROP DATABASE aqar WITH (FORCE);" -c "CREATE DATABASE aqar OWNER aqar_owner;"
sudo -u postgres pg_restore --no-owner --role=aqar_owner -d aqar /var/backups/aqar/db-<time>.dump
sudo tar -xzf /var/backups/aqar/files-<time>.tar.gz -C /var/lib/aqar      # uploads and private-uploads
sudo /opt/aqar/bin/deploy.sh --force                                        # re-applies migrations and privileges, restarts
sudo systemctl start aqar-deploy.timer
```

The private files are encrypted with `ENCRYPTION_KEY` from `/etc/aqar/aqar.env`. A backup restored on another server needs that key too, so keep the env file's secrets safe and never copy them into the repo.

## Testers (Cloudflare Access)

Zero Trust dashboard → **Access → Applications → "AQAR Staging" → Policies**:
- **Everyone with an email** (current policy "Testers - everyone"): the selector "Emails ending in" / "Everyone" with the one-time PIN. Anyone with the link can test.
- **Only invited testers:** change the policy's Include rule to **Emails**, list the addresses (or an Access group), and save. To remove someone, delete their email.
- **Revoke an active session:** Access → Applications → "AQAR Staging" → **Revoke existing tokens**, or **My Team → Users** → the user → Revoke.
- **No Access at all (open to anyone with the link):** `STAGING_REQUIRE_ACCESS=false`, see point 6 of [How staging is protected](#how-staging-is-protected). Every demo account, the super_admin included, becomes usable without any login; turn it back on when you're done.
- **Super_admin demo account:** only the emails in `STAGING_ADMIN_EMAILS`. Change them with `sudo deploy/setup-server.sh … --admin-emails "<emails>"` (or edit `/etc/aqar/site.conf` and run the setup again), then `sudo systemctl restart aqar`.

## Before production (milestone 16)

Reuse `setup-server.sh` and `deploy.sh` with `deploy/config/production.env`:
- `APP_ENV=production`, `BUILD_SCRIPT=build`, `ALLOW_SEED=false`, `DEV_QUICK_LOGIN=false`;
- the company legal settings entered per country on the back office countries screen (SPEC §2.1; the `COMPANY_*` env values are read only once, by the 7g migration, if still set when it runs);
- no `session_replication_role` grant;
- off-server backup copies.

Then confirm the pre-launch checklist (SPEC §20.1): `NODE_ENV=production`, and the dev quick login removed or disabled.
