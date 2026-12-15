## Staging — Cloudflare Access can be switched off with `STAGING_REQUIRE_ACCESS` (2026-12-13)

- New env setting `STAGING_REQUIRE_ACCESS` (`server/kernel/env.ts`): unset or `true` keeps today's staging exactly (Access settings required at startup, every request needs a valid Access JWT, quick-login super_admin only for `STAGING_ADMIN_EMAILS`).
- Explicit `false`: `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` are not required at startup (`STAGING_HOST` and the `PUBLIC_BASE_URL` match still are), the Access gate is not mounted, and the quick login offers every demo account, super_admin included, to anyone on the staging host. Each such login is audited with the reason `Cloudflare Access: disabled`. The server logs a warning at startup.
- `deploy/setup-server.sh` accepts `STAGING_REQUIRE_ACCESS=false` from the config file or `/etc/aqar/site.conf` without `--access-team` / `--access-aud`, writes it into `/etc/aqar/aqar.env`, and keeps the `site.conf` line when it rewrites that file. With Access required it now stops early when the Access values are missing.
- `docs/deploy/staging.md`: the opt-out, what it opens up, how to switch it off and back on.
