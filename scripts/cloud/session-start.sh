#!/usr/bin/env bash
# Claude Code cloud sessions (docs/dev/cloud-sessions.md): the SessionStart hook in .claude/settings.json runs
# this on every session start and resume. The environment's setup script (kept outside the repo) installed
# Node 24, PostGIS for PostgreSQL 16 (port 5433) and Playwright's system libraries; services do not survive the
# cached snapshot, so this starts them and prepares the checkout.
#
# Idempotent and quiet: its stdout is shown to Claude, so it prints only failures and one summary line. The
# details go to tmp/cloud-session.log. It always exits 0: a partial failure is reported, never fatal.
# It does nothing at all outside a cloud session (CLAUDE_CODE_REMOTE != "true").

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

set -u
ROOT="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
cd "$ROOT" || exit 0
mkdir -p tmp
LOG="$ROOT/tmp/cloud-session.log"
: >"$LOG"

PG_PORT=5433
FAILURES=()
fail() {
  FAILURES+=("$1")
  echo "cloud session: FAILED: $1"
}

# ── Node ─────────────────────────────────────────────────────────────────────
NODE_V="$(node -v 2>/dev/null || echo none)"
case "$NODE_V" in
  v24.*) NODE_OK="node $NODE_V" ;;
  *)
    NODE_OK="node $NODE_V (NOT 24)"
    fail "Node 24 missing: check the environment's setup script (found: $NODE_V)"
    ;;
esac

# ── PostgreSQL + PostGIS ─────────────────────────────────────────────────────
as_postgres() {
  # Runs psql as the postgres OS user: sudo if available, else su.
  if command -v sudo >/dev/null 2>&1; then
    sudo -n -u postgres psql -p "$PG_PORT" -v ON_ERROR_STOP=1 -qtA "$@"
  else
    local args
    printf -v args '%q ' psql -p "$PG_PORT" -v ON_ERROR_STOP=1 -qtA "$@"
    su postgres -c "$args"
  fi
}

PG_OK="postgres 16 + postgis on $PG_PORT"
service postgresql start >>"$LOG" 2>&1 || true
ready=no
for _ in $(seq 1 30); do
  if pg_isready -h localhost -p "$PG_PORT" >>"$LOG" 2>&1; then
    ready=yes
    break
  fi
  sleep 1
done
if [ "$ready" != yes ]; then
  PG_OK="postgres NOT READY on $PG_PORT"
  fail "postgres not ready on localhost:$PG_PORT after 30 s: run service postgresql start, then pg_isready -h localhost -p $PG_PORT (see tmp/cloud-session.log)"
else
  # A throwaway local database for this VM only, matching .env.example (never a real credential).
  if ! {
    [ "$(as_postgres -d postgres -c "SELECT 1 FROM pg_roles WHERE rolname = 'aqar'")" = "1" ] ||
      as_postgres -d postgres -c "CREATE ROLE aqar WITH LOGIN SUPERUSER PASSWORD 'aqar'"
  } >>"$LOG" 2>&1; then
    PG_OK="postgres role FAILED"
    fail "could not create the aqar role (see tmp/cloud-session.log)"
  elif ! {
    [ "$(as_postgres -d postgres -c "SELECT 1 FROM pg_database WHERE datname = 'aqar'")" = "1" ] ||
      as_postgres -d postgres -c "CREATE DATABASE aqar OWNER aqar"
  } >>"$LOG" 2>&1; then
    PG_OK="postgres database FAILED"
    fail "could not create the aqar database (see tmp/cloud-session.log)"
  elif ! as_postgres -d aqar -c "CREATE EXTENSION IF NOT EXISTS postgis" >>"$LOG" 2>&1; then
    PG_OK="postgis FAILED"
    fail "could not enable PostGIS in the aqar database: is PostGIS installed by the setup script? (see tmp/cloud-session.log)"
  fi
fi

# ── .env (as CI creates it; never overwritten, keys never printed) ───────────
if [ -f .env ]; then
  ENV_OK=".env ok"
elif [ ! -f .env.example ]; then
  ENV_OK=".env FAILED"
  fail ".env.example is missing, so .env could not be created"
else
  key() { node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))"; }
  if cp .env.example .env.tmp &&
    sed -i "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(key)|; s|^PHONE_HASH_KEY=.*|PHONE_HASH_KEY=$(key)|" .env.tmp &&
    sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(key)|; s|^REFRESH_TOKEN_SECRET=.*|REFRESH_TOKEN_SECRET=$(key)|" .env.tmp &&
    sed -i "s|^SEED_PHOTOS=.*|SEED_PHOTOS=placeholder|" .env.tmp &&
    grep -q '^JWT_SECRET=.\+' .env.tmp && mv .env.tmp .env; then
    ENV_OK=".env created"
  else
    rm -f .env.tmp
    ENV_OK=".env FAILED"
    fail "could not create .env from .env.example"
  fi
fi

# ── Dependencies (npm ci only when the lockfile or this script changed) ──────
STAMP="node_modules/.cloud-install.sha256"
WANT="$(cat package-lock.json "${BASH_SOURCE[0]}" 2>/dev/null | sha256sum | cut -d' ' -f1)"
if [ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$WANT" ]; then
  DEPS_OK="deps ok"
else
  # A failed install leaves no stamp, so it is retried next session.
  rm -f "$STAMP"
  if npm ci --no-audit --no-fund >>"$LOG" 2>&1; then
    echo "$WANT" >"$STAMP"
    DEPS_OK="deps installed"
  else
    DEPS_OK="deps FAILED"
    fail "npm ci failed (see tmp/cloud-session.log)"
  fi
fi

# ── Playwright chromium (the system libraries come from the setup script) ────
CHROMIUM="$(node -e "try { process.stdout.write(require('playwright').chromium.executablePath()) } catch { }" 2>/dev/null)"
if [ -n "$CHROMIUM" ] && [ -x "$CHROMIUM" ]; then
  PW_OK="chromium ok"
elif npx playwright install chromium >>"$LOG" 2>&1; then
  PW_OK="chromium installed"
else
  PW_OK="chromium FAILED"
  fail "npx playwright install chromium failed (see tmp/cloud-session.log); browser tests will not run"
fi

# ── Summary ──────────────────────────────────────────────────────────────────
if [ ${#FAILURES[@]} -eq 0 ]; then
  echo "cloud session ready: $NODE_OK, $PG_OK, $ENV_OK, $DEPS_OK, $PW_OK"
else
  echo "cloud session PARTIAL (${#FAILURES[@]} failed): $NODE_OK, $PG_OK, $ENV_OK, $DEPS_OK, $PW_OK"
fi
exit 0
