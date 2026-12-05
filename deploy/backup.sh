#!/usr/bin/env bash
# Nightly backup (aqar-backup.timer, docs/deploy/staging.md): a pg_dump of the database and a tarball of the
# uploaded and private files, kept BACKUP_KEEP_DAYS days in BACKUP_DIR (root only). Private files stay
# encrypted (useless without ENCRYPTION_KEY, which is not in the backup). Off-server copies: milestone 16.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/lib.sh
. "$HERE/lib.sh"
require_root
load_config "${AQAR_CONFIG:-$HERE/config.env}"

stamp="$(date -u +%Y%m%d-%H%M%S)"
umask 077
runuser -u postgres -- pg_dump -Fc "$DB_NAME" >"$BACKUP_DIR/db-$stamp.dump"
tar -czf "$BACKUP_DIR/files-$stamp.tar.gz" -C "$DATA_DIR" uploads private-uploads
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'files-*.tar.gz' \) -mtime +"$BACKUP_KEEP_DAYS" -delete
log "backup: db-$stamp.dump ($(du -h "$BACKUP_DIR/db-$stamp.dump" | cut -f1)), files-$stamp.tar.gz ($(du -h "$BACKUP_DIR/files-$stamp.tar.gz" | cut -f1))"
