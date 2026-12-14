#!/usr/bin/env bash
# One-time server setup for Classroom (run as root from this folder; safe to re-run).
#   CI_PUBKEY="ssh-ed25519 AAAA... github-actions-classroom" ./bootstrap.sh
# Follows this VM's conventions: CI logs in as gh-deploy, uploads to
# /srv/<app>-release and runs a root-owned /usr/local/sbin/<app>-deploy via sudo.
set -euo pipefail
cd "$(dirname "$0")"

HOST=classroom.154-61-69-151.sslip.io
SITE=/etc/nginx/sites-available/classroom
LINK=/etc/nginx/sites-enabled/classroom

echo "-> service user and folders"
id classroom >/dev/null 2>&1 || useradd --system --home-dir /opt/classroom --no-create-home --shell /usr/sbin/nologin classroom
install -d -o root -g root -m 755 /opt/classroom /var/www/classroom /var/www/classroom-acme
install -d -o classroom -g classroom -m 750 /opt/classroom/data
install -d -o gh-deploy -g gh-deploy -m 755 /srv/classroom-release
[ -f /var/www/classroom/index.html ] || echo "<!doctype html><title>Classroom</title><p>Deploying…</p>" > /var/www/classroom/index.html

echo "-> deploy command and sudo rule"
install -o root -g root -m 755 classroom-deploy /usr/local/sbin/classroom-deploy
echo "gh-deploy ALL=(root) NOPASSWD: /usr/local/sbin/classroom-deploy" > /tmp/gh-deploy-classroom
visudo -cf /tmp/gh-deploy-classroom >/dev/null
install -o root -g root -m 440 /tmp/gh-deploy-classroom /etc/sudoers.d/gh-deploy-classroom
rm -f /tmp/gh-deploy-classroom

echo "-> systemd unit"
install -o root -g root -m 644 classroom-api.service /etc/systemd/system/classroom-api.service
systemctl daemon-reload
systemctl enable classroom-api >/dev/null

if [ -n "${CI_PUBKEY:-}" ]; then
  echo "-> CI deploy key for gh-deploy"
  AK=/home/gh-deploy/.ssh/authorized_keys
  grep -qxF "$CI_PUBKEY" "$AK" || echo "$CI_PUBKEY" >> "$AK"
fi

nginx_apply() {
  ln -sfn "$SITE" "$LINK"
  if nginx -t 2>/dev/null; then systemctl reload nginx
  else echo "nginx config invalid; removing the classroom site"; rm -f "$LINK"; nginx -t && systemctl reload nginx; exit 1; fi
}

if [ ! -f "/etc/letsencrypt/live/$HOST/fullchain.pem" ]; then
  echo "-> HTTP-only site for the certificate challenge"
  sed -n '1,/^}/p' nginx-classroom.conf > "$SITE"
  nginx_apply
  echo "-> Let's Encrypt certificate"
  certbot certonly --webroot -w /var/www/classroom-acme -d "$HOST" \
    --non-interactive --agree-tos --register-unsafely-without-email \
    --deploy-hook "systemctl reload nginx"
fi

echo "-> HTTPS site"
install -o root -g root -m 644 nginx-classroom.conf "$SITE"
nginx_apply
echo "Bootstrap done: https://$HOST"
