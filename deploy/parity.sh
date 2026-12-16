#!/usr/bin/env bash
# OR-0a parity check on the server (aqar-parity.timer, hourly; also after every deploy): compares `properties` with
# `listings` and `listing_id` with `property_id` in the running release (npm run listings:parity, SPEC §40.1a),
# read-only with the runtime role. A mismatch is logged as an ERROR line in deploy.log with the JSON report, and
# the script exits 1 so the unit shows as failed (`systemctl --failed`, `journalctl -u aqar-parity -p err`).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/lib.sh
. "$HERE/lib.sh"
require_root
load_config "${AQAR_CONFIG:-$HERE/config.env}"

CURRENT="$APP_DIR/current"
[[ -L "$CURRENT" ]] || die "parity: no current release"
if [[ ! -f "$CURRENT/scripts/listings-parity.ts" ]]; then
  log "parity: skipped — the running release ($(basename "$(readlink -f "$CURRENT")")) has no parity check yet"
  exit 0
fi

set +e
report="$(as_app "$CURRENT" npm run --silent listings:parity -- --json --limit 50 2>&1)"
code=$?
set -e
case "$code" in
  0) log "parity: OK — $(echo "$report" | jq -r '"\(.properties) properties, \(.listings) listings, listing_id on \(.tables | length) tables"' 2>/dev/null || echo "$report")" ;;
  1)
    log "parity: ERROR MISMATCH — properties and listings disagree (OR-0a double write): $report"
    echo "parity: MISMATCH $report" >&2
    exit 1
    ;;
  *)
    log "parity: ERROR — the check did not run (exit $code): $report"
    echo "parity: did not run: $report" >&2
    exit 1
    ;;
esac
