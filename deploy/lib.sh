#!/usr/bin/env bash
# Shared helpers for the deploy scripts (sourced, not run). Bash strict mode is set by the caller.

# Loads deploy/config/<name>.env (committed settings) and, when present, /etc/aqar/site.conf (site values).
load_config() {
  local config_file="$1"
  [[ -f "$config_file" ]] || { echo "Config not found: $config_file" >&2; exit 1; }
  set -a
  # shellcheck disable=SC1090
  . "$config_file"
  if [[ -f "${ETC_DIR:-/etc/aqar}/site.conf" ]]; then
    # shellcheck disable=SC1091
    . "${ETC_DIR:-/etc/aqar}/site.conf"
  fi
  set +a
}

log() {
  local line
  line="$(date -u '+%Y-%m-%dT%H:%M:%SZ') $*"
  echo "$line"
  if [[ -n "${LOG_DIR:-}" && -d "$LOG_DIR" ]]; then echo "$line" >>"$LOG_DIR/deploy.log"; fi
}

die() {
  log "ERROR: $*"
  exit 1
}

require_root() {
  [[ $EUID -eq 0 ]] || { echo "Run as root (sudo)." >&2; exit 1; }
}

# Runs a command as the app user with the app's environment, from a directory. The env file is root-only
# (600): root reads it here and passes the variables down; the app user can't read the file itself.
as_app() {
  local dir="$1"
  shift
  (
    set -a
    # shellcheck disable=SC1091
    . "$ETC_DIR/aqar.env"
    set +a
    export HOME="$DATA_DIR"
    runuser -u "$APP_USER" -- env -C "$dir" "$@"
  )
}

# Same, with DATABASE_URL pointing at the owner role (migrations, seed).
as_app_owner_db() {
  local dir="$1"
  shift
  (
    set -a
    # shellcheck disable=SC1091
    . "$ETC_DIR/aqar.env"
    set +a
    export DATABASE_URL="$DATABASE_URL_OWNER" HOME="$DATA_DIR"
    runuser -u "$APP_USER" -- env -C "$dir" "$@"
  )
}

# Database privileges after every migration (SPEC §18 milestone 16): the runtime role may read and write
# the app tables, but only INSERT and SELECT on the append-only tables, and only SELECT on knex_migrations (the
# super_admin's "System status" card shows the latest migration; SPEC §9), nothing on knex_migrations_lock.
apply_db_grants() {
  runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q -d "$DB_NAME" <<SQL
GRANT USAGE ON SCHEMA public TO $DB_APP;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO $DB_APP;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO $DB_APP;
REVOKE ALL ON knex_migrations, knex_migrations_lock FROM $DB_APP;
GRANT SELECT ON knex_migrations TO $DB_APP;
DO \$\$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_log', 'status_history', 'listing_indicator_snapshots'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM $DB_APP', t);
    END IF;
  END LOOP;
END
\$\$;
SQL
}

health_ok() {
  curl -fsS --max-time 5 "http://127.0.0.1:${PORT}/api/v1/health" >/dev/null 2>&1
}

wait_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT_S))
  while ((SECONDS < deadline)); do
    if health_ok; then return 0; fi
    sleep 3
  done
  return 1
}
