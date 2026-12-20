#!/usr/bin/env bash
# Put the HRMS app live at peoplenexa.in on this server (host nginx + Docker),
# retiring the app that serves the domain now. The app gets its own fresh,
# empty Postgres in Docker; you set up your company on the first-run page.
#
# Run on the server, as root, from a checkout of the repo:
#   sudo bash deploy/vps/deploy.sh --check      only list what runs here; changes nothing
#   sudo bash deploy/vps/deploy.sh              list, back up, then swap (asks before each change)
#   sudo bash deploy/vps/deploy.sh --rollback /root/peoplenexa-backup-<time>
#
# Options (environment variables):
#   APP_PORT=3100        port on 127.0.0.1 that nginx forwards to
#   OLD_CONTAINERS="a b" containers to stop, if you'd rather name them than pick them
#
# Secrets are made here with openssl and kept in deploy/vps/.env (mode 600).
set -euo pipefail

DOMAIN=peoplenexa.in
APP_PORT="${APP_PORT:-3100}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT="$ROOT/deploy/vps"
ENV_FILE="$KIT/.env"
SITE_NAME="$DOMAIN"
SITE_AVAIL="/etc/nginx/sites-available/$SITE_NAME"
SITE_ENABLED="/etc/nginx/sites-enabled/$SITE_NAME"

say()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
warn() { printf '\033[33m!! %s\033[0m\n' "$*"; }
die()  { printf '\033[31mxx %s\033[0m\n' "$*" >&2; exit 1; }
ask()  { local a; read -r -p "$1 [type yes] " a; [ "$a" = "yes" ]; }
compose() { docker compose -f "$KIT/docker-compose.yml" --env-file "$ENV_FILE" "$@"; }

[ "$(id -u)" -eq 0 ] || die "Run as root (sudo)."

# ---------------------------------------------------------------- look
nginx_files_for_domain() {
  grep -rlE "server_name[^;]*\b(www\.)?${DOMAIN//./\\.}\b" /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null || true
}

inventory() {
  say "Docker containers"
  docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}' || true
  say "Docker Compose projects"
  docker compose ls -a 2>/dev/null || true
  say "Listening ports"
  ss -ltnp 2>/dev/null | awk 'NR==1 || /LISTEN/' || true
  say "Other process managers"
  command -v pm2 >/dev/null && pm2 ls || echo "pm2: not installed"
  systemctl list-units --type=service --state=running --no-pager 2>/dev/null \
    | grep -iE 'node|next|pm2|hrms|gunicorn|uvicorn|php' || echo "no matching systemd services"
  say "nginx sites that serve $DOMAIN"
  local f
  for f in $(nginx_files_for_domain); do
    echo "--- $f"
    grep -nE 'server_name|proxy_pass|root |listen|ssl_certificate ' "$f" || true
  done
  say "Certificates"
  ls /etc/letsencrypt/live 2>/dev/null || echo "none in /etc/letsencrypt/live"
  say "DNS"
  echo "$DOMAIN -> $(getent ahostsv4 $DOMAIN | awk 'NR==1{print $1}')"
  echo "www.$DOMAIN -> $(getent ahostsv4 www.$DOMAIN | awk 'NR==1{print $1}')"
  echo "this server's addresses: $(hostname -I 2>/dev/null)"
}

# Containers publishing a port that the domain's nginx config forwards to.
guess_old_containers() {
  local ports p
  ports=$(nginx_files_for_domain | xargs -r grep -hoE 'proxy_pass\s+https?://[^;]+' \
          | grep -oE ':[0-9]+' | tr -d : | sort -u)
  for p in $ports; do
    docker ps --format '{{.Names}} {{.Ports}}' | awk -v p=":$p->" 'index($0,p){print $1}'
  done | sort -u
}

if [ "${1:-}" = "--check" ]; then inventory; exit 0; fi

# ---------------------------------------------------------------- rollback
if [ "${1:-}" = "--rollback" ]; then
  B="${2:-}"; [ -d "$B" ] || die "Give the backup folder, e.g. /root/peoplenexa-backup-20261220-1830"
  say "Rolling back from $B"
  compose down || true
  rm -f "$SITE_ENABLED" "$SITE_AVAIL"
  if [ -f "$B/disabled-nginx-files.txt" ]; then
    while read -r f; do cp -a "$B/nginx-disabled/$(basename "$f")" "$f"; echo "restored $f"; done < "$B/disabled-nginx-files.txt"
  fi
  nginx -t && systemctl reload nginx
  if [ -f "$B/stopped-containers.txt" ]; then
    while read -r c; do
      r=$(cat "$B/restart-$c.txt" 2>/dev/null || echo unless-stopped)
      docker update --restart="$r" "$c" >/dev/null; docker start "$c"; echo "started $c"
    done < "$B/stopped-containers.txt"
  fi
  say "Old app is back. The new app's data volume was kept."
  exit 0
fi

# ---------------------------------------------------------------- 1. preflight
say "1/8 Checking tools"
command -v docker >/dev/null || die "Docker is not installed."
docker compose version >/dev/null 2>&1 || die "The Docker Compose plugin is missing (apt install docker-compose-plugin)."
command -v nginx >/dev/null || die "nginx is not installed on the host."
command -v openssl >/dev/null || die "openssl is missing."
command -v curl >/dev/null || die "curl is missing."
if ! command -v certbot >/dev/null; then
  warn "certbot is not installed; it is needed for HTTPS."
  ask "Install certbot and its nginx plugin with apt now?" && apt-get update && apt-get install -y certbot python3-certbot-nginx \
    || die "Install certbot, then run this again."
fi
MEM_MB=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
[ "$MEM_MB" -lt 2500 ] && warn "Only ${MEM_MB} MB of memory: the build may fail. A 2 GB swap file helps."

# ---------------------------------------------------------------- 2. look
say "2/8 What runs here now"
TS=$(date +%Y%m%d-%H%M)
BACKUP="/root/peoplenexa-backup-$TS"
mkdir -p "$BACKUP"; chmod 700 "$BACKUP"
inventory | tee "$BACKUP/inventory.txt"

# ---------------------------------------------------------------- 3. back up
say "3/8 Backing up to $BACKUP"
tar -czf "$BACKUP/etc-nginx.tgz" -C / etc/nginx
[ -d /etc/letsencrypt ] && tar -czf "$BACKUP/etc-letsencrypt.tgz" -C / etc/letsencrypt
read -r -a OLD <<< "${OLD_CONTAINERS:-$(guess_old_containers | tr '\n' ' ')}"
if [ "${#OLD[@]}" -eq 0 ]; then
  warn "No running container was found behind $DOMAIN's nginx config."
  read -r -p "Names of containers to stop (space separated, empty for none): " -a OLD
fi
for c in "${OLD[@]}"; do
  docker inspect "$c" > "$BACKUP/inspect-$c.json" || die "No container named $c"
  docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$c" > "$BACKUP/restart-$c.txt"
  wd=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$c" 2>/dev/null || true)
  if [ -n "$wd" ] && [ -d "$wd" ]; then
    mkdir -p "$BACKUP/compose-$c"
    find "$wd" -maxdepth 1 -type f \( -name '*compose*.y*ml' -o -name '.env*' -o -name 'Dockerfile*' \) \
      -exec cp -a {} "$BACKUP/compose-$c/" \;
  fi
done
echo "Saved nginx, certificates and the old containers' settings."

# ---------------------------------------------------------------- 4. secrets
say "4/8 Settings file"
if [ ! -f "$ENV_FILE" ]; then
  umask 077
  {
    echo "APP_PORT=$APP_PORT"
    echo "FIELD_ENCRYPTION_KEY=$(openssl rand -hex 32)"
    echo "SETUP_TOKEN=$(openssl rand -hex 8)"
    PW=$(openssl rand -hex 24)
    echo "COMPOSE_PROFILES=localdb"
    echo "POSTGRES_PASSWORD=$PW"
    echo "DATABASE_URL=postgresql://hrms:$PW@db:5432/hrms"
  } > "$ENV_FILE"
  umask 022
  echo "Made $ENV_FILE with the secrets (not printed)."
else
  echo "Using the existing $ENV_FILE."
fi
chmod 600 "$ENV_FILE"
grep -q '^DATABASE_URL=' "$ENV_FILE" || die "$ENV_FILE has no DATABASE_URL."
APP_PORT=$(grep -E '^APP_PORT=' "$ENV_FILE" | cut -d= -f2 || echo "$APP_PORT")

# ---------------------------------------------------------------- 5. build (old app still serving)
say "5/8 Building the new app (the old one keeps running meanwhile)"
compose build

# ---------------------------------------------------------------- 6. swap
say "6/8 Swapping apps"
echo "Will stop: ${OLD[*]:-nothing}"
echo "Will disable these nginx files for $DOMAIN: $(nginx_files_for_domain | tr '\n' ' ')"
ask "Stop the old app and switch $DOMAIN to the new one?" || die "Stopped before changing anything. Backup is in $BACKUP."

: > "$BACKUP/stopped-containers.txt"
for c in "${OLD[@]}"; do
  docker update --restart=no "$c" >/dev/null
  docker stop "$c" >/dev/null && echo "$c" >> "$BACKUP/stopped-containers.txt" && echo "stopped $c"
done
if ss -ltn | awk '{print $4}' | grep -qE "[:.]$APP_PORT\$"; then
  die "Port $APP_PORT is still taken. Set APP_PORT in $ENV_FILE to a free port, then run: bash $0 --rollback $BACKUP, and run again."
fi

if grep -q '^COMPOSE_PROFILES=localdb' "$ENV_FILE"; then
  compose up -d db
  for i in $(seq 1 40); do compose exec -T db pg_isready -U hrms -d hrms >/dev/null 2>&1 && break; sleep 2; done
fi
compose up -d app
echo -n "Waiting for the app"
for i in $(seq 1 60); do
  curl -fsS "http://127.0.0.1:$APP_PORT/api/health" >/dev/null 2>&1 && { echo " up"; break; }
  echo -n "."; sleep 3
  [ "$i" -eq 60 ] && { echo; compose logs --tail=60 app; die "The app did not start. Undo with: bash $0 --rollback $BACKUP"; }
done

mkdir -p "$BACKUP/nginx-disabled"; : > "$BACKUP/disabled-nginx-files.txt"
for f in $(nginx_files_for_domain); do
  [ "$f" = "$SITE_ENABLED" ] && continue
  others=$(grep -hoE 'server_name[^;]+' "$f" | sed 's/server_name//' | tr ' ' '\n' \
           | grep -vE "^(|www\.)?${DOMAIN//./\\.}$|^$" || true)
  if [ -n "$others" ]; then
    warn "$f also serves: $(echo $others). Remove the $DOMAIN server blocks from it by hand, then run again."
    die "Left nginx unchanged. Undo the app swap with: bash $0 --rollback $BACKUP"
  fi
  cp -a "$f" "$BACKUP/nginx-disabled/"; echo "$f" >> "$BACKUP/disabled-nginx-files.txt"
  rm -f "$f"; echo "disabled $f"
done
sed "s/__APP_PORT__/$APP_PORT/" "$KIT/nginx-peoplenexa.conf" > "$SITE_AVAIL"
ln -sf "$SITE_AVAIL" "$SITE_ENABLED"
nginx -t || die "nginx config test failed. Undo with: bash $0 --rollback $BACKUP"
systemctl reload nginx

# ---------------------------------------------------------------- 7. https
say "7/8 HTTPS certificate"
echo "certbot may ask for an email and to accept Let's Encrypt's terms; those answers are yours."
certbot --nginx -d "$DOMAIN" -d "www.$DOMAIN" --redirect --keep-until-expiring \
  || warn "certbot did not finish. The site works over http; run the certbot line above again once DNS points here."

# ---------------------------------------------------------------- 8. check
say "8/8 Checking the site"
curl -fsS "http://127.0.0.1:$APP_PORT/api/health" && echo
code=$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/login" || true)
echo "https://$DOMAIN/login answered $code"
echo
echo "Backup and undo:  bash $0 --rollback $BACKUP"
echo "Logs:             docker compose -f $KIT/docker-compose.yml logs -f app"
if compose exec -T app node -e "const{PrismaClient}=require('@prisma/client');new PrismaClient().tenant.count().then(n=>process.exit(n?1:0))" 2>/dev/null; then
  echo
  echo "The database is empty. Open https://$DOMAIN, it goes to the setup page."
  echo "Setup code: $(grep -E '^SETUP_TOKEN=' "$ENV_FILE" | cut -d= -f2)"
fi
