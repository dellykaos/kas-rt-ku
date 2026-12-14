#!/usr/bin/env bash
# Menambahkan site kasrtku.nijmans.com ke Caddy existing secara idempoten.
# Script tidak mengubah konfigurasi container Caddy atau site lain.
set -euo pipefail

if [ "${1:-}" = '-h' ] || [ "${1:-}" = '--help' ]; then
  cat <<'USAGE'
Pemakaian: CONFIRM_CADDY_GO_LIVE=KASRTKU ./scripts/configure-caddy-vps.sh

Prasyarat: DNS kasrtku.nijmans.com sudah mengarah ke 43.173.35.230 dan aplikasi
sudah berjalan sehat di container kas-rt-ku pada network webnet. Script membackup
/root/Caddyfile, menolak blok hostname yang berbeda dari reverse_proxy kas-rt-ku:3000,
menjalankan caddy validate, lalu reload. Konfirmasi go-live eksplisit tetap wajib di issue.
USAGE
  exit 0
fi

VPS_HOST=${VPS_HOST:-root@43.173.35.230}
DOMAIN=${DOMAIN:-kasrtku.nijmans.com}
EXPECTED_IP=${EXPECTED_IP:-43.173.35.230}
CONTAINER_NAME=${CONTAINER_NAME:-kas-rt-ku}
CADDY_CONTAINER=${CADDY_CONTAINER:-caddy}
REMOTE_CADDYFILE=${REMOTE_CADDYFILE:-/root/Caddyfile}
CONFIRM=${CONFIRM_CADDY_GO_LIVE:-}

if [ "$CONFIRM" != 'KASRTKU' ]; then
  echo 'Perubahan Caddy/go-live dibatalkan. Set CONFIRM_CADDY_GO_LIVE=KASRTKU hanya setelah konfirmasi eksplisit.' >&2
  exit 2
fi

for cmd in ssh dig curl; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Perintah wajib tidak tersedia: $cmd" >&2; exit 2; }
done

assert_safe_word() {
  label=$1
  value=$2
  case "$value" in
    ''|*[!A-Za-z0-9@%+=:,./_-]*)
      echo "Nilai $label mengandung karakter yang tidak aman untuk shell: $value" >&2
      exit 2
      ;;
  esac
}

for pair in \
  "VPS_HOST=$VPS_HOST" \
  "DOMAIN=$DOMAIN" \
  "EXPECTED_IP=$EXPECTED_IP" \
  "CONTAINER_NAME=$CONTAINER_NAME" \
  "CADDY_CONTAINER=$CADDY_CONTAINER" \
  "REMOTE_CADDYFILE=$REMOTE_CADDYFILE"; do
  assert_safe_word "${pair%%=*}" "${pair#*=}"
done

printf '%s\n' '==> Memeriksa DNS publik'
if ! dig +short "$DOMAIN" A | grep -Fx "$EXPECTED_IP" >/dev/null 2>&1; then
  echo "DNS $DOMAIN belum mengarah ke $EXPECTED_IP. TLS Caddy belum bisa diterbitkan." >&2
  exit 1
fi

printf '%s\n' '==> Memeriksa container aplikasi dan Caddy di VPS'
ssh "$VPS_HOST" "docker inspect '$CONTAINER_NAME' >/dev/null 2>&1 && docker inspect '$CADDY_CONTAINER' >/dev/null 2>&1"
if ! ssh "$VPS_HOST" "docker exec '$CONTAINER_NAME' sh -c 'wget -qO- http://127.0.0.1:3000/ >/dev/null'" >/dev/null 2>&1; then
  echo "Container aplikasi $CONTAINER_NAME tidak merespons HTTP lokal." >&2
  exit 1
fi

printf '%s\n' '==> Mencatat baseline site existing'
profile_before=$(curl -fsS -o /dev/null -w '%{http_code}' 'https://nijmans.com' || echo failed)
fx_before=$(curl -fsS -o /dev/null -w '%{http_code}' 'https://fx-dakol.nijmans.com' || echo failed)
printf 'baseline nijmans.com=%s fx-dakol.nijmans.com=%s\n' "$profile_before" "$fx_before"

timestamp=$(date -u +%Y%m%dT%H%M%SZ)-$$
backup_path="$REMOTE_CADDYFILE.kasrt-backup-$timestamp"
printf '%s\n' '==> Membackup Caddyfile remote'
ssh "$VPS_HOST" "cp '$REMOTE_CADDYFILE' '$backup_path'; chmod 600 '$backup_path'"

if ssh "$VPS_HOST" "grep -F -- '$DOMAIN {' '$REMOTE_CADDYFILE' >/dev/null 2>&1"; then
  if ! ssh "$VPS_HOST" "grep -F -A1 -- '$DOMAIN {' '$REMOTE_CADDYFILE' | grep -F 'reverse_proxy $CONTAINER_NAME:3000' >/dev/null 2>&1"; then
    echo "Blok $DOMAIN sudah ada tetapi tidak reverse_proxy ke $CONTAINER_NAME:3000. Perbaiki manual; script tidak menimpa." >&2
    exit 1
  fi
  printf '%s\n' '==> Blok host sudah sesuai; tidak menambah duplikat'
else
  printf '%s\n' '==> Menambahkan blok host baru'
  printf '\n%s {\n\treverse_proxy %s:3000\n}\n' "$DOMAIN" "$CONTAINER_NAME" |
    ssh "$VPS_HOST" "cat >> '$REMOTE_CADDYFILE'"
fi

printf '%s\n' '==> Validasi konfigurasi Caddy'
if ! ssh "$VPS_HOST" "docker exec '$CADDY_CONTAINER' caddy validate --config /etc/caddy/Caddyfile"; then
  echo 'Validasi gagal; mengembalikan Caddyfile dari backup.' >&2
  ssh "$VPS_HOST" "cp '$backup_path' '$REMOTE_CADDYFILE'" || true
  exit 1
fi

printf '%s\n' '==> Reload Caddy'
ssh "$VPS_HOST" "docker exec '$CADDY_CONTAINER' caddy reload --config /etc/caddy/Caddyfile"

printf '%s\n' '==> Menunggu HTTPS host baru'
live=0
for _ in $(seq 1 60); do
  status=$(curl -fsS -o /dev/null -w '%{http_code}' "https://$DOMAIN" 2>/dev/null || true)
  if [ "$status" = 200 ]; then
    live=1
    break
  fi
  sleep 2
done

printf '%s\n' '==> Memeriksa ulang site existing'
profile_after=$(curl -fsS -o /dev/null -w '%{http_code}' 'https://nijmans.com' || echo failed)
fx_after=$(curl -fsS -o /dev/null -w '%{http_code}' 'https://fx-dakol.nijmans.com' || echo failed)
printf 'sesudah nijmans.com=%s fx-dakol.nijmans.com=%s\n' "$profile_after" "$fx_after"

if [ "$live" != 1 ]; then
  echo "https://$DOMAIN belum merespons 200 setelah 120 detik. Caddyfile valid dan site existing tetap dicek; rollback manual: ssh $VPS_HOST \"cp '$backup_path' '$REMOTE_CADDYFILE' && docker exec '$CADDY_CONTAINER' caddy reload --config /etc/caddy/Caddyfile\"" >&2
  exit 1
fi
if [ "$profile_after" != 200 ] || [ "$fx_after" != 200 ]; then
  echo 'Site existing tidak kembali 200 setelah reload. Periksa segera sebelum melanjutkan.' >&2
  exit 1
fi

printf 'Konfigurasi Caddy selesai. Backup Caddyfile: %s\n' "$backup_path"
