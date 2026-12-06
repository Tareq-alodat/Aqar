## Cloud sessions: SessionStart hook (2026-12-07)

- `.claude/settings.json` (now committed; local Claude files stay ignored) runs `scripts/cloud/session-start.sh` on session start/resume. In a Claude Code cloud session (`CLAUDE_CODE_REMOTE=true`) it checks Node 24, starts PostgreSQL 16 on 5433 and creates the throwaway `aqar` role/database with PostGIS, creates `.env` as CI does (never overwriting it), runs `npm ci` only when the lockfile or the script changed (sha256 stamp), and installs Playwright's chromium if missing; quiet, idempotent, one summary line, exit 0 with every failure listed. Elsewhere it does nothing.
- `docs/dev/cloud-sessions.md`: the environment (setup script, network allowlist, env vars), the hook, the checks, and the rules (never merge; no real secrets; never touch staging).
- Unit test: outside a cloud session the script exits 0, prints nothing and creates nothing. CI runs shellcheck on `scripts/cloud/*.sh`.
