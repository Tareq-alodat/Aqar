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

# Restricted SSH access for the "Staging action" GitHub workflow (.github/workflows/staging-action.yml,
# docs/deploy/staging.md "Run actions from GitHub"). The public key is committed as deploy/config/ci-<APP_ENV>.pub
# (public by nature); this installs it for the user aqar-ci with a forced command, so the key can only run
# ci-ssh-command.sh, which accepts the fixed action names and nothing else, each through one exact sudo rule.
# No key file (or an empty one): the access is removed. Idempotent and cheap: deploy.sh calls it on every run.
CI_USER=aqar-ci
CI_ACTIONS=(status deploy deploy-force parity backup)
install_ci_access() {
  local key_file="$1" home="/home/$CI_USER" key="" auth sudoers tmp a
  if [[ -f "$key_file" ]]; then key="$(grep -vE '^\s*(#|$)' "$key_file" || true)"; fi
  if [[ -z "$key" ]]; then
    if [[ -f "$home/.ssh/authorized_keys" || -f /etc/sudoers.d/aqar-ci ]]; then
      rm -f "$home/.ssh/authorized_keys" /etc/sudoers.d/aqar-ci
      log "ci-access: removed (no $(basename "$key_file"))"
    fi
    return 0
  fi
  if [[ "$(wc -l <<<"$key")" -ne 1 || ! "$key" =~ ^ssh-ed25519\ [A-Za-z0-9+/]+=*(\ [^\"]*)?$ ]]; then
    log "ci-access: ERROR $(basename "$key_file") must hold exactly one ssh-ed25519 public key — access unchanged"
    return 0
  fi
  if ! id "$CI_USER" >/dev/null 2>&1; then
    useradd --create-home --shell /bin/sh "$CI_USER"
    usermod -p '*' "$CI_USER" # no password, but not "locked" (a locked account can't use a key either)
    log "ci-access: created user $CI_USER"
  fi
  # Owned by root: the account can't change its own keys.
  install -d -o root -g root -m 755 "$home/.ssh"
  auth="restrict,command=\"$APP_DIR/bin/ci-ssh-command.sh\" $key"
  if [[ "$(cat "$home/.ssh/authorized_keys" 2>/dev/null)" != "$auth" ]]; then
    printf '%s\n' "$auth" >"$home/.ssh/authorized_keys.tmp"
    chown root:root "$home/.ssh/authorized_keys.tmp"
    chmod 644 "$home/.ssh/authorized_keys.tmp"
    mv -f "$home/.ssh/authorized_keys.tmp" "$home/.ssh/authorized_keys"
    log "ci-access: key installed for $CI_USER ($(cut -d' ' -f3- <<<"$key"))"
  fi
  sudoers="# AQAR (deploy/lib.sh install_ci_access): the staging-action workflow's fixed actions, nothing else."
  for a in "${CI_ACTIONS[@]}"; do sudoers+=$'\n'"$CI_USER ALL=(root) NOPASSWD: $APP_DIR/bin/ci-action.sh $a"; done
  if [[ "$(cat /etc/sudoers.d/aqar-ci 2>/dev/null)" != "$sudoers" ]]; then
    tmp="$(mktemp)"
    printf '%s\n' "$sudoers" >"$tmp"
    if visudo -cqf "$tmp"; then
      install -o root -g root -m 440 "$tmp" /etc/sudoers.d/aqar-ci
      log "ci-access: sudo rules installed (${CI_ACTIONS[*]})"
    else
      log "ci-access: ERROR the generated sudo rules did not pass visudo — not installed"
    fi
    rm -f "$tmp"
  fi
}
