#!/usr/bin/env bash
# OR-0a parity check on the server (aqar-parity.timer, hourly; also after every deploy): compares `properties` with
# `listings` and `listing_id` with `property_id` in the running release (npm run listings:parity, SPEC §40.1a),
# read-only with the runtime role. A mismatch is logged as an ERROR line in deploy.log with the JSON report, and
# the script exits 1 so the unit shows as failed (`systemctl --failed`, `journalctl -u aqar-parity -p err`).
# Each run also writes its result and counts (no row ids, no messages) to $DATA_DIR/status/parity.json, which the
# super_admin's "System status" card on the back-office home reads through the release's `.status` link (SPEC §9).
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

# The status file for the back-office card: result, time and counts only. Writing it never changes this script's
# log lines or exit code (a failure to write is ignored). `.status` in the running release points at the folder.
write_status() {
  local result="$1" counts="${2:-}"
  [[ -n "$counts" ]] || counts='{}'
  {
    install -d -m 755 "$DATA_DIR/status" &&
      ln -sfn "$DATA_DIR/status" "$CURRENT/.status" &&
      jq -cn --arg result "$result" --arg at "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" --argjson counts "$counts" \
        '{check: "listings_parity", result: $result, checkedAt: $at} + $counts' >"$DATA_DIR/status/parity.json.tmp" &&
      chmod 644 "$DATA_DIR/status/parity.json.tmp" &&
      mv -f "$DATA_DIR/status/parity.json.tmp" "$DATA_DIR/status/parity.json"
  } 2>/dev/null || true
}
COUNTS='{properties, listings, tables: (.tables | length), listingMismatches, listingIdMismatches: ([.listingIds[].rows] | add // 0)}'

set +e
report="$(as_app "$CURRENT" npm run --silent listings:parity -- --json --limit 50 2>&1)"
code=$?
set -e
case "$code" in
  0)
    write_status ok "$(echo "$report" | jq -c "$COUNTS" 2>/dev/null || echo '{}')"
    log "parity: OK — $(echo "$report" | jq -r '"\(.properties) properties, \(.listings) listings, listing_id on \(.tables | length) tables"' 2>/dev/null || echo "$report")" ;;
  1)
    write_status mismatch "$(echo "$report" | jq -c "$COUNTS" 2>/dev/null || echo '{}')"
    log "parity: ERROR MISMATCH — properties and listings disagree (OR-0a double write): $report"
    echo "parity: MISMATCH $report" >&2
    exit 1
    ;;
  *)
    write_status error
    log "parity: ERROR — the check did not run (exit $code): $report"
    echo "parity: did not run: $report" >&2
    exit 1
    ;;
esac
