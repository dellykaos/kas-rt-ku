#!/usr/bin/env bash
# Migrasi satu arah database produksi Mac -> volume VPS.
# Script sengaja menolak volume target non-kosong dan tidak menjalankan aplikasi VPS.
set -euo pipefail

if [ "${1:-}" = '-h' ] || [ "${1:-}" = '--help' ]; then
  cat <<'USAGE'
Pemakaian: CONFIRM_PRODUCTION_MIGRATION=PINDAHKAN ./scripts/migrate-production-db.sh

Wajib dijalankan setelah ./deploy.sh upload agar image aplikasi yang sama sudah ada di VPS.
Script menghentikan container lokal, membuat backup terverifikasi di luar repo, memindahkan DB,
lalu membiarkan container lokal berhenti supaya tidak ada dua penulis. Jalankan ./deploy.sh start
setelah script ini berhasil, lalu konfigurasi Caddy/go-live lewat runbook README.

Variabel opsional: VPS_HOST, APP_REF, APP_IMAGE, LOCAL_CONTAINER, LOCAL_VOLUME, REMOTE_VOLUME,
BACKUP_DIR, REMOTE_MIGRATION_DIR.
USAGE
  exit 0
fi

VPS_HOST=${VPS_HOST:-root@43.173.35.230}
APP_REF=${APP_REF:-31a8ad512ad049a1939c0571c315169771158648}
LOCAL_CONTAINER=${LOCAL_CONTAINER:-kas-rt-ku-app-1}
LOCAL_VOLUME=${LOCAL_VOLUME:-kasrt-data}
REMOTE_VOLUME=${REMOTE_VOLUME:-kasrt-data}
BACKUP_DIR=${BACKUP_DIR:-$HOME/kasrt-backups}
REMOTE_MIGRATION_DIR=${REMOTE_MIGRATION_DIR:-/root/kasrt-migration}
CONFIRM=${CONFIRM_PRODUCTION_MIGRATION:-}

if [ "$CONFIRM" != 'PINDAHKAN' ]; then
  echo 'Migrasi produksi dibatalkan. Set CONFIRM_PRODUCTION_MIGRATION=PINDAHKAN hanya setelah izin cutover eksplisit.' >&2
  exit 2
fi

for cmd in git docker ssh tar; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Perintah wajib tidak tersedia: $cmd" >&2; exit 2; }
done

if ! APP_SHA=$(git rev-parse --verify "$APP_REF^{commit}" 2>/dev/null); then
  echo "APP_REF tidak ditemukan sebagai commit: $APP_REF" >&2
  exit 2
fi
SHORT_SHA=${APP_SHA:0:12}
APP_IMAGE=${APP_IMAGE:-kas-rt-ku:app-$SHORT_SHA}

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
  "APP_IMAGE=$APP_IMAGE" \
  "LOCAL_CONTAINER=$LOCAL_CONTAINER" \
  "LOCAL_VOLUME=$LOCAL_VOLUME" \
  "REMOTE_VOLUME=$REMOTE_VOLUME" \
  "REMOTE_MIGRATION_DIR=$REMOTE_MIGRATION_DIR"; do
  assert_safe_word "${pair%%=*}" "${pair#*=}"
done

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
project_dir=$(dirname "$script_dir")
. "$script_dir/backup-common.sh"

if ! repo_dir_physical=$(CDPATH= cd -P "$project_dir" 2>/dev/null && pwd -P); then
  echo 'Lokasi repo tidak dapat dipastikan.' >&2
  exit 2
fi
if ! backup_dir_physical=$(resolve_physical_path "$BACKUP_DIR"); then
  echo 'Lokasi direktori backup tidak dapat dipastikan.' >&2
  exit 2
fi
if ! assert_backup_outside_repo "$backup_dir_physical" "$repo_dir_physical"; then
  echo 'Direktori backup harus berada di luar repo.' >&2
  exit 2
fi
if ! prepare_backup_directory "$backup_dir_physical"; then
  exit 1
fi
if ! backup_dir_abs=$(resolve_physical_path "$backup_dir_physical"); then
  echo 'Lokasi direktori backup tidak dapat dipastikan.' >&2
  exit 2
fi

if ! docker image inspect "$APP_IMAGE" >/dev/null 2>&1; then
  echo "Image lokal $APP_IMAGE tidak ditemukan. Jalankan ./deploy.sh upload dulu." >&2
  exit 1
fi
if ! ssh "$VPS_HOST" "docker image inspect '$APP_IMAGE' >/dev/null 2>&1"; then
  echo "Image remote $APP_IMAGE tidak ditemukan di VPS. Jalankan ./deploy.sh upload dulu." >&2
  exit 1
fi
if ! docker volume inspect "$LOCAL_VOLUME" >/dev/null 2>&1; then
  echo "Volume lokal $LOCAL_VOLUME tidak ditemukan." >&2
  exit 1
fi
if ! docker container inspect "$LOCAL_CONTAINER" >/dev/null 2>&1; then
  echo "Container lokal $LOCAL_CONTAINER tidak ditemukan." >&2
  exit 1
fi

printf '%s\n' '==> Memeriksa volume remote kosong sebelum menyentuh aplikasi lokal'
remote_entries=$(ssh "$VPS_HOST" "docker run --rm --entrypoint sh -v '$REMOTE_VOLUME:/data' '$APP_IMAGE' -c 'find /data -mindepth 1 -maxdepth 1 -print -quit'")
if [ -n "$remote_entries" ]; then
  echo "Volume remote $REMOTE_VOLUME tidak kosong; migrasi ditolak supaya tidak menimpa data." >&2
  exit 1
fi

timestamp=$(date -u +%Y%m%dT%H%M%SZ)-$$
copy_volume="kasrt-migration-copy-$timestamp"
restore_volume="kasrt-migration-verify-$timestamp"
archive_name="kasrt-production-migration-$timestamp.tar.gz"
archive_path="$backup_dir_abs/$archive_name"
snapshot_dir=
copy_volume_created=0
restore_volume_created=0
local_stopped=0
migration_success=0

cleanup() {
  if [ "$copy_volume_created" = 1 ]; then
    docker volume rm -f "$copy_volume" >/dev/null 2>&1 || true
  fi
  if [ "$restore_volume_created" = 1 ]; then
    docker volume rm -f "$restore_volume" >/dev/null 2>&1 || true
  fi
  if [ -n "$snapshot_dir" ] && [ -d "$snapshot_dir" ]; then
    rm -rf -- "$snapshot_dir"
  fi
  if [ "$migration_success" != 1 ] && [ "$local_stopped" = 1 ]; then
    echo 'Migrasi tidak selesai; menjalankan kembali container lokal.' >&2
    docker start "$LOCAL_CONTAINER" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

printf '%s\n' '==> Menghentikan container lokal untuk mencegah split-brain writes'
if [ "$(docker inspect --format '{{.State.Running}}' "$LOCAL_CONTAINER")" = true ]; then
  docker stop "$LOCAL_CONTAINER" >/dev/null
  local_stopped=1
fi

printf '%s\n' '==> Membuat volume scratch dan menyalin hanya file SQLite aktif'
docker volume create "$copy_volume" >/dev/null
copy_volume_created=1
docker volume create "$restore_volume" >/dev/null
restore_volume_created=1

ALPINE_IMAGE=${ALPINE_IMAGE:-alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf}

docker run --rm \
  -v "$LOCAL_VOLUME:/src:ro" \
  "$ALPINE_IMAGE" \
  sh -c 'test -f /src/kas-rt.db'

docker run --rm \
  -v "$LOCAL_VOLUME:/src:ro" \
  -v "$copy_volume:/work" \
  "$ALPINE_IMAGE" \
  sh -c '
    set -eu
    umask 077
    cp -p /src/kas-rt.db /work/kas-rt.db
    if [ -f /src/kas-rt.db-wal ]; then cp -p /src/kas-rt.db-wal /work/kas-rt.db-wal; fi
    if [ -f /src/kas-rt.db-shm ]; then cp -p /src/kas-rt.db-shm /work/kas-rt.db-shm; fi
  '

snapshot_dir=$(mktemp -d "$backup_dir_abs/kasrt-migration-work.XXXXXX")
chmod 700 "$snapshot_dir"

printf '%s\n' '==> Membuat snapshot konsisten dengan VACUUM INTO'
docker run --rm -u 0 \
  -v "$copy_volume:/work" \
  -v "$snapshot_dir:/snapshot" \
  -v "$script_dir:/tools:ro" \
  --entrypoint node \
  "$APP_IMAGE" \
  /tools/sqlite-consistency.mjs vacuum /work/kas-rt.db /snapshot/kas-rt.db

chmod 600 "$snapshot_dir/kas-rt.db"
umask 077
tar czf "$archive_path" -C "$snapshot_dir" kas-rt.db
chmod 600 "$archive_path"
printf 'Backup sumber terverifikasi awal: %s\n' "$archive_path"

printf '%s\n' '==> Memverifikasi arsip dengan restore ke volume scratch lokal'
docker run --rm -u 0 \
  -v "$restore_volume:/restore-target" \
  -v "$backup_dir_abs:/backup:ro" \
  "$ALPINE_IMAGE" \
  sh -c '
    set -eu
    tar xzf "/backup/'"$archive_name"'" -C /restore-target
    chown 1000:1000 /restore-target /restore-target/kas-rt.db
    chmod 600 /restore-target/kas-rt.db
  '

verify_local() {
  docker run --rm -u 0 \
    -v "$restore_volume:/verify:ro" \
    -v "$script_dir:/tools:ro" \
    --entrypoint node \
    "$APP_IMAGE" \
    /tools/sqlite-consistency.mjs verify /verify/kas-rt.db
}

verification_json=$(verify_local)
printf 'Verifikasi lokal: %s\n' "$verification_json"

printf '%s\n' '==> Mengirim arsip backup ke VPS di luar repo'
ssh "$VPS_HOST" "umask 077; mkdir -p '$REMOTE_MIGRATION_DIR'; cat > '$REMOTE_MIGRATION_DIR/sqlite-consistency.mjs'; chmod 600 '$REMOTE_MIGRATION_DIR/sqlite-consistency.mjs'" < "$script_dir/sqlite-consistency.mjs"
cat "$archive_path" | ssh "$VPS_HOST" "cat > '$REMOTE_MIGRATION_DIR/$archive_name'; chmod 600 '$REMOTE_MIGRATION_DIR/$archive_name'"

printf '%s\n' '==> Restore arsip ke volume remote'
ssh "$VPS_HOST" "docker run --rm -u 0 --entrypoint sh -v '$REMOTE_VOLUME:/data' -v '$REMOTE_MIGRATION_DIR:/restore:ro' '$APP_IMAGE' -c 'set -eu; tar xzf /restore/$archive_name -C /data; chown 1000:1000 /data /data/kas-rt.db; chmod 600 /data/kas-rt.db'"

printf '%s\n' '==> Memverifikasi database hasil restore di VPS sebelum aplikasi start'
remote_verification_json=$(ssh "$VPS_HOST" "docker run --rm -u 0 --entrypoint node -v '$REMOTE_VOLUME:/verify:ro' -v '$REMOTE_MIGRATION_DIR:/tools:ro' '$APP_IMAGE' /tools/sqlite-consistency.mjs verify /verify/kas-rt.db")
printf 'Verifikasi remote: %s\n' "$remote_verification_json"

if [ "$remote_verification_json" != "$verification_json" ]; then
  echo 'Fingerprint/count database remote tidak sama dengan verifikasi lokal. Aplikasi VPS tidak boleh di-start.' >&2
  exit 1
fi

migration_success=1
printf '%s\n' '==> Migrasi database selesai dan cocok'
printf 'Backup lokal: %s\n' "$archive_path"
printf 'Backup remote: %s/%s\n' "$REMOTE_MIGRATION_DIR" "$archive_name"
printf '%s\n' 'Container lokal sengaja dibiarkan berhenti untuk mencegah dua penulis. Langkah berikut: ./deploy.sh start lalu konfigurasi Caddy setelah konfirmasi go-live.'
