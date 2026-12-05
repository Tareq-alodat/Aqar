#!/usr/bin/env bash
# Resets staging to the demo seed (docs/deploy/staging.md): an empty database (re-migrated), no uploaded
# files, then the seed. Run by hand, or nightly by aqar-reseed.timer when NIGHTLY_RESEED=true.
#
#   sudo /opt/aqar/bin/reseed.sh --yes
#
# Refuses unless ALLOW_SEED=true in the deploy config (never in production; the seed itself also refuses
# when APP_ENV=production).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/lib.sh
. "$HERE/lib.sh"
require_root
load_config "${AQAR_CONFIG:-$HERE/config.env}"
[[ "$ALLOW_SEED" == "true" && "$APP_ENV" != "production" ]] || die "reseed refused: ALLOW_SEED is not true (or APP_ENV=production)"
[[ "${1:-}" == "--yes" ]] || { echo "This deletes all staging data and uploads. Run with --yes."; exit 1; }

exec 9>/run/aqar-deploy.lock
flock 9 # never during a deploy

CURRENT="$APP_DIR/current"
[[ -L "$CURRENT" ]] || die "no current release: run deploy.sh first"
log "reseed: start"
systemctl stop aqar.service

# Database: dropped and created again, owned by the owner role, with the extensions.
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q -d postgres -c "DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE);" -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_OWNER};"
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q -d "$DB_NAME" <<SQL
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE ${DB_NAME} TO ${DB_APP};
SQL

# Files: only the contents of the two upload folders (guarded paths).
for dir in "$DATA_DIR/uploads" "$DATA_DIR/private-uploads"; do
  [[ "$dir" == /var/lib/aqar/* && -d "$dir" ]] || die "unexpected upload folder: $dir"
  find "$dir" -mindepth 1 -delete
done

as_app_owner_db "$CURRENT" npm run --silent db:migrate >>"$LOG_DIR/deploy.log" 2>&1 || die "reseed: migrations failed"
as_app_owner_db "$CURRENT" npm run --silent db:seed >>"$LOG_DIR/deploy.log" 2>&1 || die "reseed: seed failed"
apply_db_grants

systemctl start aqar.service
if wait_healthy; then log "reseed: done — healthy"; else die "reseed: the app is not healthy after the reseed (journalctl -u aqar)"; fi
