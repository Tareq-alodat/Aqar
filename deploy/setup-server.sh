#!/usr/bin/env bash
# One-time (idempotent) server setup for AQAR on Ubuntu 24.04 (docs/deploy/staging.md).
#
#   sudo deploy/setup-server.sh deploy/config/staging.env \
#     --host staging.example.com --access-team team.cloudflareaccess.com --access-aud <AUD> \
#     --admin-emails "a@example.com,b@example.com"
#
# With STAGING_REQUIRE_ACCESS=false in the config file or in /etc/aqar/site.conf (Cloudflare Access off; see
# "How staging is protected" in docs/deploy/staging.md), --access-team and --access-aud are not needed.
#
# Safe to run again: it only adds what is missing and never replaces existing secrets.
# It does not install or touch cloudflared (installed separately with its token in /etc/cloudflared/token);
# it only checks that the service is running.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/lib.sh
. "$HERE/lib.sh"
require_root

CONFIG="${1:?usage: setup-server.sh <config.env> [--host H] [--access-team T] [--access-aud A] [--admin-emails E]}"
shift
SITE_HOST="" SITE_TEAM="" SITE_AUD="" SITE_ADMINS=""
while (($#)); do
  case "$1" in
    --host) SITE_HOST="$2"; shift 2 ;;
    --access-team) SITE_TEAM="$2"; shift 2 ;;
    --access-aud) SITE_AUD="$2"; shift 2 ;;
    --admin-emails) SITE_ADMINS="$2"; shift 2 ;;
    *) die "unknown option $1" ;;
  esac
done
load_config "$CONFIG"
export DEBIAN_FRONTEND=noninteractive

# ── 1. Updates (no release upgrade: stays on 24.04), base packages ─────────────
log "setup: apt update + upgrade (same release)"
apt-get update -q
apt-get -y -q -o Dpkg::Options::=--force-confold upgrade
apt-get -y -q install ca-certificates curl git xz-utils jq unattended-upgrades fail2ban \
  postgresql-16 postgresql-16-postgis-3 postgresql-contrib

# Security updates every day, automatically.
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

# ── 2. SSH key-only, fail2ban ─────────────────────────────────────────────────
cat >/etc/ssh/sshd_config.d/60-aqar.conf <<'EOF'
# AQAR: key-only SSH (deploy/setup-server.sh)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
EOF
sshd -t && systemctl reload ssh
cat >/etc/fail2ban/jail.d/aqar.local <<'EOF'
[sshd]
enabled = true
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban >/dev/null
systemctl restart fail2ban

# ── 3. Firewall: inbound SSH only (the site comes in through the Cloudflare tunnel) ─
# Oracle's Ubuntu image manages iptables (netfilter-persistent); ufw is not used there. Check, don't rewrite.
if iptables -S INPUT | grep -q -- '-j REJECT' && ! iptables -S INPUT | grep -E -- '--dport (80|443|3000)' | grep -q ACCEPT; then
  log "setup: firewall OK (INPUT: SSH, ICMP, loopback, established; everything else rejected)"
else
  die "firewall: INPUT is not 'SSH only' — check iptables -S INPUT before continuing"
fi

# ── 4. Node 24 LTS (arm64/x64), from nodejs.org with its checksum ─────────────
if ! command -v node >/dev/null || [[ "$(node -v)" != v24.* ]]; then
  arch="$(uname -m)"; case "$arch" in aarch64) narch=arm64 ;; x86_64) narch=x64 ;; *) die "unsupported arch $arch" ;; esac
  tmp="$(mktemp -d)"
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  file="$(grep -oE "node-v24\.[0-9]+\.[0-9]+-linux-${narch}\.tar\.xz" "$tmp/SHASUMS256.txt" | head -1)"
  [[ -n "$file" ]] || die "Node 24 tarball not found"
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c -)
  mkdir -p /usr/local/lib/nodejs
  tar -xJf "$tmp/$file" -C /usr/local/lib/nodejs
  ln -sfn "/usr/local/lib/nodejs/${file%.tar.xz}" /usr/local/lib/nodejs/current
  for b in node npm npx; do ln -sfn "/usr/local/lib/nodejs/current/bin/$b" "/usr/local/bin/$b"; done
  rm -f "$tmp/$file" "$tmp/SHASUMS256.txt" && rmdir "$tmp"
fi
log "setup: node $(node -v), npm $(npm -v)"

# ── 5. App user and folders ───────────────────────────────────────────────────
id "$APP_USER" >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$APP_USER"
install -d -o root -g root -m 755 "$APP_DIR" "$APP_DIR/bin"
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$APP_DIR/releases" "$APP_DIR/repo"
install -d -o "$APP_USER" -g "$APP_USER" -m 750 "$DATA_DIR" "$DATA_DIR/uploads" "$DATA_DIR/seed-cache" "$DATA_DIR/npm-cache"
install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$DATA_DIR/private-uploads"
install -d -o root -g "$APP_USER" -m 750 "$ETC_DIR"
install -d -o root -g root -m 700 "$BACKUP_DIR"
install -d -o root -g root -m 755 "$LOG_DIR"

# Site values (not in the repo): host, Cloudflare Access, admin emails.
if [[ -n "$SITE_HOST$SITE_TEAM$SITE_AUD$SITE_ADMINS" ]]; then
  # A STAGING_REQUIRE_ACCESS line already in site.conf is kept when the file is rewritten.
  keep_access="$(grep -E '^STAGING_REQUIRE_ACCESS=' "$ETC_DIR/site.conf" 2>/dev/null || true)"
  umask 077
  {
    echo "# AQAR site values (deploy/setup-server.sh). Not secrets, but not in the public repo."
    echo "SITE_HOST=\"${SITE_HOST}\""
    echo "CF_ACCESS_TEAM_DOMAIN=\"${SITE_TEAM}\""
    echo "CF_ACCESS_AUD=\"${SITE_AUD}\""
    echo "STAGING_ADMIN_EMAILS=\"${SITE_ADMINS}\""
    if [[ -n "$keep_access" ]]; then echo "$keep_access"; fi
  } >"$ETC_DIR/site.conf"
  chown root:root "$ETC_DIR/site.conf"; chmod 600 "$ETC_DIR/site.conf"
  umask 022
  load_config "$CONFIG"
fi
[[ -n "${SITE_HOST:-}" ]] || die "site values missing: pass --host/--access-team/--access-aud/--admin-emails once"
# Cloudflare Access is required unless STAGING_REQUIRE_ACCESS=false is set explicitly (config file or site.conf).
STAGING_REQUIRE_ACCESS="${STAGING_REQUIRE_ACCESS:-true}"
case "$STAGING_REQUIRE_ACCESS" in true | false) ;; *) die "STAGING_REQUIRE_ACCESS must be true or false" ;; esac
if [[ "$STAGING_REQUIRE_ACCESS" == true ]]; then
  [[ -n "${CF_ACCESS_TEAM_DOMAIN:-}" && -n "${CF_ACCESS_AUD:-}" ]] ||
    die "Cloudflare Access values missing: pass --access-team/--access-aud (or set STAGING_REQUIRE_ACCESS=false to run without Access)"
else
  log "setup: WARNING: STAGING_REQUIRE_ACCESS=false: Cloudflare Access is off; the staging host is open to anyone with the link"
fi

# ── 6. PostgreSQL 16 + PostGIS: tuning, two roles, the database ───────────────
cat >/etc/postgresql/16/main/conf.d/aqar.conf <<EOF
# AQAR (deploy/setup-server.sh). shared_buffers also keeps memory use above Oracle's idle-reclaim threshold.
listen_addresses = 'localhost'
max_connections = ${PG_MAX_CONNECTIONS}
shared_buffers = ${PG_SHARED_BUFFERS}
effective_cache_size = ${PG_EFFECTIVE_CACHE_SIZE}
work_mem = ${PG_WORK_MEM}
maintenance_work_mem = ${PG_MAINTENANCE_WORK_MEM}
random_page_cost = 1.1
effective_io_concurrency = 200
wal_buffers = 16MB
checkpoint_completion_target = 0.9
EOF
systemctl restart postgresql
systemctl enable postgresql >/dev/null

# Secrets: generated here, once, never the dev ones; /etc/aqar/aqar.env (600, app user).
ENV_FILE="$ETC_DIR/aqar.env"
key32() { openssl rand -base64 32; }
pwgen() { openssl rand -hex 24; }
if [[ ! -f "$ENV_FILE" ]]; then
  log "setup: generating $ENV_FILE (new secrets)"
  owner_pw="$(pwgen)"; app_pw="$(pwgen)"
  umask 077
  cat >"$ENV_FILE" <<EOF
# AQAR server environment (generated on the server by deploy/setup-server.sh; never commit, never copy elsewhere).
NODE_ENV="production"
APP_ENV="${APP_ENV}"
PORT="${PORT}"
DATABASE_URL="postgres://${DB_APP}:${app_pw}@localhost:5432/${DB_NAME}"
DATABASE_URL_OWNER="postgres://${DB_OWNER}:${owner_pw}@localhost:5432/${DB_NAME}"
JWT_SECRET="$(key32)"
REFRESH_TOKEN_SECRET="$(key32)"
ENCRYPTION_KEY="$(key32)"
PHONE_HASH_KEY="$(key32)"
UPLOAD_DIR="${DATA_DIR}/uploads"
PRIVATE_UPLOAD_DIR="${DATA_DIR}/private-uploads"
EOF
  umask 022
fi
# Non-secret settings: (re)written from the config and site values on every run.
set_env() {
  local k="$1" v="$2"
  if grep -q "^${k}=" "$ENV_FILE"; then sed -i "s|^${k}=.*|${k}=\"${v}\"|" "$ENV_FILE"; else echo "${k}=\"${v}\"" >>"$ENV_FILE"; fi
}
set_env APP_ENV "$APP_ENV"
set_env PUBLIC_BASE_URL "https://${SITE_HOST}"
set_env STAGING_HOST "$SITE_HOST"
set_env STAGING_ADMIN_EMAILS "${STAGING_ADMIN_EMAILS:-}"
set_env STAGING_REQUIRE_ACCESS "$STAGING_REQUIRE_ACCESS"
set_env CF_ACCESS_TEAM_DOMAIN "${CF_ACCESS_TEAM_DOMAIN:-}"
set_env CF_ACCESS_AUD "${CF_ACCESS_AUD:-}"
set_env DEV_QUICK_LOGIN "$DEV_QUICK_LOGIN"
set_env UPLOAD_QUOTA_MB "$UPLOAD_QUOTA_MB"
set_env SEED_PHOTOS "$SEED_PHOTOS"
set_env SEED_MARKETS "${SEED_MARKETS:-}"
set_env npm_config_cache "${DATA_DIR}/npm-cache"
# Root only: systemd reads it for the service (EnvironmentFile), and the deploy scripts pass it down.
chown root:root "$ENV_FILE"
chmod 600 "$ENV_FILE"

# Roles and database (passwords from the env file; never printed).
# shellcheck disable=SC1090
owner_pw="$(set -a; . "$ENV_FILE"; echo "$DATABASE_URL_OWNER" | sed -E 's|^postgres://[^:]+:([^@]+)@.*|\1|')"
app_pw="$(set -a; . "$ENV_FILE"; echo "$DATABASE_URL" | sed -E 's|^postgres://[^:]+:([^@]+)@.*|\1|')"
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q -d postgres \
  -v owner="$DB_OWNER" -v app="$DB_APP" -v db="$DB_NAME" -v owner_pw="$owner_pw" -v app_pw="$app_pw" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'owner') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'owner') \gexec
SELECT format('CREATE ROLE %I LOGIN', :'app') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app') \gexec
ALTER ROLE :"owner" PASSWORD :'owner_pw';
ALTER ROLE :"app" PASSWORD :'app_pw';
SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'owner') WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec
SQL
unset owner_pw app_pw
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q -d "$DB_NAME" <<SQL
-- Extensions need a superuser: created here, used by the migrations (IF NOT EXISTS).
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE ${DB_NAME} TO ${DB_APP};
SQL
if [[ "$ALLOW_SEED" == "true" ]]; then
  # Staging only: the demo reseed empties the append-only tables (server/kernel/db/devTruncate.ts), which needs this.
  runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q -d postgres -c "GRANT SET ON PARAMETER session_replication_role TO ${DB_OWNER};"
fi

# ── 7. systemd units ───────────────────────────────────────────────────────────
install -m 755 "$HERE"/*.sh "$APP_DIR/bin/"
install -m 644 "$HERE/config/$(basename "$CONFIG")" "$APP_DIR/bin/config.env"
for unit in "$HERE"/systemd/*; do
  sed -e "s|@APP_USER@|$APP_USER|g" -e "s|@APP_DIR@|$APP_DIR|g" -e "s|@ETC_DIR@|$ETC_DIR|g" -e "s|@DATA_DIR@|$DATA_DIR|g" \
    "$unit" >"/etc/systemd/system/$(basename "$unit")"
done
systemctl daemon-reload
systemctl enable aqar.service >/dev/null
systemctl enable --now aqar-deploy.timer aqar-backup.timer aqar-parity.timer >/dev/null
# The GitHub "Staging action" workflow's restricted key, if one is committed for this environment (docs/deploy/staging.md).
install_ci_access "$HERE/config/ci-${APP_ENV}.pub"
if [[ "$NIGHTLY_RESEED" == "true" ]]; then systemctl enable --now aqar-reseed.timer >/dev/null; else systemctl disable --now aqar-reseed.timer >/dev/null 2>&1 || true; fi

# ── 8. cloudflared: installed separately; only checked ──────────────────────────
systemctl is-active --quiet cloudflared && log "setup: cloudflared active" || log "WARNING: cloudflared is not active (see docs/deploy/staging.md)"

log "setup: done. First deploy: sudo $APP_DIR/bin/deploy.sh (it seeds on the first install)."
