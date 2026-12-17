#!/usr/bin/env bash
# The fixed actions of the "Staging action" GitHub workflow (docs/deploy/staging.md "Run actions from GitHub"),
# run as root through the aqar-ci key's forced command (ci-ssh-command.sh) and one exact sudo rule per action.
#
#   ci-action.sh status         # read-only: running commit, services, health, parity result, recent deploy log lines
#   ci-action.sh deploy         # deploy.sh: deploy origin/<branch> if it changed
#   ci-action.sh deploy-force   # deploy.sh --force: rebuild and redeploy the current commit
#   ci-action.sh parity         # parity.sh: the listings parity check (the contract check from OR-0c PR 4)
#   ci-action.sh backup         # backup.sh: a pg_dump + files tarball now, like the nightly timer (kept in BACKUP_DIR)
#
# The repository is public, so the workflow's log is too: this prints only the deploy scripts' own log lines
# (cut to 300 characters), never npm/build output, environment files or site values.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/lib.sh
. "$HERE/lib.sh"
require_root
load_config "${AQAR_CONFIG:-$HERE/config.env}"

ACTION="${1:-}"
short() { cut -c1-300; }
log_lines() { grep -E '^[0-9TZ:-]+ (deploy|parity|backup|reseed|ci-access|ci-action):' | short; }

# Runs a script in its own systemd unit, so it finishes even if the SSH connection drops, and prints the
# deploy.log lines it wrote. The exit code is the script's.
run_unit() {
  local name="$1" before code=0
  shift
  before="$(wc -l <"$LOG_DIR/deploy.log" 2>/dev/null || echo 0)"
  log "ci-action: $ACTION (GitHub workflow)"
  # AQAR_LOCK_WAIT_S: wait for a deploy that is already running (the 2-minute timer) instead of skipping.
  systemd-run --quiet --wait --collect --unit="aqar-ci-$name-$(date -u +%s)" \
    -E AQAR_LOCK_WAIT_S=1200 -p StandardOutput=null -p StandardError=null "$@" || code=$?
  tail -n +"$((before + 1))" "$LOG_DIR/deploy.log" | log_lines
  return "$code"
}

case "$ACTION" in
  status)
    current="$(readlink -f "$APP_DIR/current" 2>/dev/null || true)"
    echo "release:  $(basename "${current:-none}")"
    echo "commit:   $(cat "$current/.deployed-sha" 2>/dev/null || echo unknown)"
    echo "deployed: $(jq -r '.deployedAt // "unknown"' "$current/.deploy-info.json" 2>/dev/null || echo unknown)"
    echo "branch:   ${BRANCH}"
    for s in aqar cloudflared postgresql; do echo "service $s: $(systemctl is-active "$s" 2>/dev/null || true)"; done
    if health_ok; then echo "health:   ok"; else echo "health:   FAILING"; fi
    echo "parity:   $(jq -c . "$DATA_DIR/status/parity.json" 2>/dev/null | short || echo 'not reported yet')"
    echo "disk /:   $(df -h --output=used,size,pcent / | tail -1 | tr -s ' ')"
    echo "timers:"
    { systemctl list-timers --no-pager --no-legend 'aqar-*' 2>/dev/null || true; } | awk '{print "  " $NF " next " $1 " " $2 " " $3}'
    echo "recent log lines:"
    tail -n 400 "$LOG_DIR/deploy.log" 2>/dev/null | log_lines | tail -n 20 | sed 's/^/  /'
    ;;
  deploy) run_unit deploy "$APP_DIR/bin/deploy.sh" ;;
  deploy-force) run_unit deploy "$APP_DIR/bin/deploy.sh" --force ;;
  parity) run_unit parity "$APP_DIR/bin/parity.sh" ;;
  backup) run_unit backup "$APP_DIR/bin/backup.sh" ;;
  *)
    echo "unknown action: ${ACTION:-none}" >&2
    exit 2 ;;
esac
