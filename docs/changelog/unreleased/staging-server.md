## Staging server (2026-12-05)

A permanent test copy behind Cloudflare Access that updates itself from `main`. SPEC §0, §18; `docs/deploy/staging.md`.

- **Environments:** `APP_ENV=development|staging|production` (`server/appEnv.ts`). The production guards key on `APP_ENV=production`: the launch checks, refusing the quick login, refusing to seed or truncate. Staging runs the production build with `NODE_ENV=production`, `APP_ENV=staging`.
- **Build modes:**
  - `npm run build` (production) and `npm run build:staging`. Only staging includes the quick-login panel (`__QUICK_LOGIN_PANEL__`).
  - Each build writes `build/build-mode.json`; the server refuses a build that doesn't match `APP_ENV`, and `check:client` accepts only a production build.
- **Cloudflare Access:** on staging every request needs a valid `Cf-Access-Jwt-Assertion` (jose, the team's certs, AUD, issuer, expiry), or gets 403. Only the local health check is exempt.
- **Quick login on staging:**
  - it needs `APP_ENV=staging`, `DEV_QUICK_LOGIN=true`, `STAGING_HOST` as the request host, and a verified Access JWT;
  - the super_admin is only for `STAGING_ADMIN_EMAILS` (case-insensitive);
  - each login is audited with the Access email.
  - Development stays localhost-only.
- **Tester safety:**
  - a fixed banner "نسخة تجريبية — بيانات وهمية / Test version — demo data";
  - `X-Robots-Tag: noindex` and the robots meta tag on every page, and `robots.txt` disallows all;
  - **demo phone range** `079 000 XXXX`: on staging any other number is refused everywhere, and call/WhatsApp buttons are disabled with a note;
  - startup refuses email or WhatsApp provider settings;
  - an upload quota (`UPLOAD_QUOTA_MB`) with a warning at 80 % and 507 past it.
- **Seed:** every phone is in the demo range (listers, supervisors, contact numbers, applicants, and the contact-details examples in two descriptions). No realistic numbers remain.
- **`deploy/`:**
  - `setup-server.sh`: updates without a release upgrade, unattended-upgrades, fail2ban, key-only SSH, a firewall check, Node 24 (checksum verified), PostgreSQL 16 + PostGIS tuned, owner and runtime roles, the app user and folders, `/etc/aqar/aqar.env` with new secrets (root 600), and the systemd units;
  - `deploy.sh`: pull-based, every 2 minutes, with rollback on a failed health check;
  - `reseed.sh` (the nightly timer is off by default) and `backup.sh` (7 days);
  - cloudflared is only checked, never reinstalled.
- **Tests:**
  - Unit: APP_ENV, the staging config and start-up checks, the quick-login caller, demo phones, the upload quota.
  - DB: the Access gate (missing, wrong AUD, issuer, key or expiry, no email), the health exemption, noindex and robots, the banner, demo phones only, no call links, and the quick login (super_admin only for the listed email, audit, host). Plus the configuration guards.
