#!/usr/bin/env bash
# Pull-based deploy (docs/deploy/staging.md): run every 2 minutes by aqar-deploy.timer, or by hand.
#
#   sudo /opt/aqar/bin/deploy.sh            # deploy origin/<branch> if it changed
#   sudo /opt/aqar/bin/deploy.sh --force    # rebuild and redeploy the current commit
#
# Steps on a new commit: export the commit into a new release folder → npm ci → build → migrate (owner
# role) + privileges → switch /opt/aqar/current → restart → health check. If the health check fails, the
# previous release is put back and restarted. Seeding happens only on the very first install (or reseed.sh).
# No secrets in GitHub: the server pulls the public repo over HTTPS.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/lib.sh
. "$HERE/lib.sh"
require_root
load_config "${AQAR_CONFIG:-$HERE/config.env}"

FORCE=false
[[ "${1:-}" == "--force" ]] && FORCE=true

exec 9>/run/aqar-deploy.lock
# AQAR_LOCK_WAIT_S (the GitHub "Staging action" via ci-action.sh): wait for a running deploy instead of skipping.
if [[ -n "${AQAR_LOCK_WAIT_S:-}" ]]; then
  flock -w "$AQAR_LOCK_WAIT_S" 9 || { log "deploy: another deploy is still running after ${AQAR_LOCK_WAIT_S}s"; exit 1; }
else
  flock -n 9 || { echo "another deploy is running"; exit 0; }
fi

REPO="$APP_DIR/repo"
CURRENT="$APP_DIR/current"

# 1. What is on the branch now?
if [[ ! -d "$REPO/.git" ]]; then
  runuser -u "$APP_USER" -- git clone --quiet --no-checkout "$REPO_URL" "$REPO"
fi
runuser -u "$APP_USER" -- git -C "$REPO" fetch --quiet --prune origin main
# A temporary branch (BRANCH=<branch> in site.conf, to try a PR) is followed only until it is merged into
# main or deleted; then the override is removed and staging follows main again, without anyone touching it.
if [[ "$BRANCH" != "main" ]]; then
  if ! runuser -u "$APP_USER" -- git -C "$REPO" fetch --quiet origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" 2>/dev/null; then
    log "deploy: branch $BRANCH no longer exists — following main"
    BRANCH=main
  elif runuser -u "$APP_USER" -- git -C "$REPO" merge-base --is-ancestor "origin/$BRANCH" origin/main; then
    log "deploy: branch $BRANCH is merged into main — following main"
    BRANCH=main
  fi
  if [[ "$BRANCH" == main && -f "$ETC_DIR/site.conf" ]]; then sed -i '/^BRANCH=/d' "$ETC_DIR/site.conf"; fi
fi
SHA="$(runuser -u "$APP_USER" -- git -C "$REPO" rev-parse "origin/$BRANCH")"
# The GitHub workflow's restricted key (deploy/config/ci-<APP_ENV>.pub in the running release): checked on every run,
# so adding or deleting the key file in the repo turns the access on or off a few minutes after the deploy.
if [[ -d "$CURRENT/deploy" ]]; then install_ci_access "$CURRENT/deploy/config/ci-${APP_ENV}.pub" || log "ci-access: ERROR could not update (deploy continues)"; fi
DEPLOYED="$(cat "$CURRENT/.deployed-sha" 2>/dev/null || true)"
if [[ "$SHA" == "$DEPLOYED" && "$FORCE" == false ]]; then exit 0; fi

FIRST_INSTALL=false
[[ -L "$CURRENT" ]] || FIRST_INSTALL=true
PREVIOUS="$(readlink -f "$CURRENT" 2>/dev/null || true)"
SUBJECT="$(runuser -u "$APP_USER" -- git -C "$REPO" log -1 --format=%s "$SHA")"
log "deploy: start ${SHA:0:7} (${SUBJECT}) — previous ${DEPLOYED:0:7}"

# 2. New release folder from the commit (no .git inside).
RELEASE="$APP_DIR/releases/$(date -u +%Y%m%d%H%M%S)-${SHA:0:7}"
install -d -o "$APP_USER" -g "$APP_USER" "$RELEASE"
runuser -u "$APP_USER" -- bash -c "git -C '$REPO' archive '$SHA' | tar -x -C '$RELEASE'"
echo "$SHA" >"$RELEASE/.deployed-sha"
ln -sfn "$DATA_DIR/seed-cache" "$RELEASE/.seed-cache"
# The status folder (parity.sh writes parity.json there) for the super_admin's "System status" card (SPEC §9).
install -d -m 755 "$DATA_DIR/status"
ln -sfn "$DATA_DIR/status" "$RELEASE/.status"
chown -h "$APP_USER:$APP_USER" "$RELEASE/.deployed-sha" "$RELEASE/.seed-cache" "$RELEASE/.status"

fail() {
  log "deploy: FAILED ${SHA:0:7} at: $1 — the running release is unchanged"
  exit 1
}

# 3. Install and build (dev dependencies are needed to build and to run tsx).
as_app "$RELEASE" npm ci --include=dev --no-audit --no-fund --loglevel=error >>"$LOG_DIR/deploy.log" 2>&1 || fail "npm ci"
as_app "$RELEASE" npm run --silent "$BUILD_SCRIPT" >>"$LOG_DIR/deploy.log" 2>&1 || fail "build"

# 4. Migrations as the owner role, then the runtime role's privileges.
as_app_owner_db "$RELEASE" npm run --silent db:migrate >>"$LOG_DIR/deploy.log" 2>&1 || fail "migrations"
apply_db_grants || fail "database privileges"

# 5. First install only: the demo seed (never in production: ALLOW_SEED=false there, and the seed refuses).
if [[ "$FIRST_INSTALL" == true && "$ALLOW_SEED" == true ]]; then
  log "deploy: first install — seeding the demo data"
  as_app_owner_db "$RELEASE" npm run --silent db:seed >>"$LOG_DIR/deploy.log" 2>&1 || fail "seed"
  apply_db_grants || fail "database privileges"
fi

# 6. Switch, restart, health check; roll back on failure. The commit and the switch time are baked into the release
# for the "System status" card (read by the app, never from git at request time).
jq -cn --arg commit "$SHA" --arg at "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" '{commit: $commit, deployedAt: $at}' >"$RELEASE/.deploy-info.json" || true
chown "$APP_USER:$APP_USER" "$RELEASE/.deploy-info.json" 2>/dev/null || true
ln -sfn "$RELEASE" "$CURRENT"
systemctl restart aqar.service
if wait_healthy; then
  log "deploy: OK ${SHA:0:7} — healthy"
else
  if [[ -n "$PREVIOUS" && -d "$PREVIOUS" ]]; then
    ln -sfn "$PREVIOUS" "$CURRENT"
    systemctl restart aqar.service
    if wait_healthy; then
      log "deploy: ROLLED BACK ${SHA:0:7} — health check failed; back on $(basename "$PREVIOUS") (healthy). Migrations are forward-only and stay applied."
    else
      log "deploy: ROLLBACK UNHEALTHY — $(basename "$PREVIOUS") does not answer either; see journalctl -u aqar"
    fi
  else
    log "deploy: FAILED ${SHA:0:7} — health check failed and there is no previous release"
  fi
  exit 1
fi

# 7. Keep the newest releases; refresh the scripts from this release for the next runs.
mapfile -t old < <(ls -1dt "$APP_DIR"/releases/*/ 2>/dev/null | tail -n +"$((KEEP_RELEASES + 1))")
for d in "${old[@]}"; do
  d="${d%/}"
  [[ "$d" == "$APP_DIR"/releases/* && "$d" != "$(readlink -f "$CURRENT")" ]] && rm -rf -- "$d"
done
install -m 755 "$RELEASE"/deploy/*.sh "$APP_DIR/bin/"

# 8. The OR-0a parity check (SPEC §40.1a): its timer is installed here once, so an existing server gets it with the
# deploy that brings it (setup-server.sh installs it too); then one run on the new release. A mismatch is logged
# as an ERROR and fails the hourly unit; the deploy itself stays done.
if [[ -f "$RELEASE/deploy/systemd/aqar-parity.timer" && ! -f /etc/systemd/system/aqar-parity.timer ]]; then
  for unit in "$RELEASE"/deploy/systemd/aqar-parity.*; do
    sed -e "s|@APP_DIR@|$APP_DIR|g" "$unit" >"/etc/systemd/system/$(basename "$unit")"
  done
  systemctl daemon-reload
  systemctl enable --now aqar-parity.timer >/dev/null
  log "deploy: installed aqar-parity.timer (hourly)"
fi
if [[ -x "$APP_DIR/bin/parity.sh" ]]; then "$APP_DIR/bin/parity.sh" || true; fi
