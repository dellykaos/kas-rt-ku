#!/usr/bin/env bash
# Deploy Kas RT-ku ke VPS produksi di belakang Caddy.
# Tidak memindahkan database; migrasi DB memakai scripts/migrate-production-db.sh.
set -euo pipefail

usage() {
  cat >&2 <<'USAGE'
Pemakaian: ./deploy.sh [all|upload|start]

Variabel lingkungan penting:
  VPS_HOST             default root@43.173.35.230
  APP_REF              default SHA 31a8ad5 yang tree-nya identik dengan head QA 71a4634
  IMAGE_REPOSITORY     default kas-rt-ku
  IMAGE_TAG            default app-<sha12>
  CONTAINER_NAME       default kas-rt-ku
  NETWORK_NAME         default webnet
  DATA_VOLUME          default kasrt-data
  REMOTE_ENV_FILE      default /root/kasrt/kasrt.env
  ALLOW_EMPTY_DATABASE wajib yes hanya bila sengaja start tanpa /data/kas-rt.db
USAGE
  exit 2
}

action=${1:-all}
case "$action" in
  all|upload|start) ;;
  -h|--help) usage ;;
  *) usage ;;
esac

VPS_HOST=${VPS_HOST:-root@43.173.35.230}
APP_REF=${APP_REF:-31a8ad512ad049a1939c0571c315169771158648}
IMAGE_REPOSITORY=${IMAGE_REPOSITORY:-kas-rt-ku}
CONTAINER_NAME=${CONTAINER_NAME:-kas-rt-ku}
NETWORK_NAME=${NETWORK_NAME:-webnet}
DATA_VOLUME=${DATA_VOLUME:-kasrt-data}
REMOTE_ENV_FILE=${REMOTE_ENV_FILE:-/root/kasrt/kasrt.env}
ALLOW_EMPTY_DATABASE=${ALLOW_EMPTY_DATABASE:-no}

for cmd in git docker ssh gzip tar; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Perintah wajib tidak tersedia: $cmd" >&2; exit 2; }
done

if ! APP_SHA=$(git rev-parse --verify "$APP_REF^{commit}" 2>/dev/null); then
  echo "APP_REF tidak ditemukan sebagai commit: $APP_REF" >&2
  exit 2
fi
SHORT_SHA=${APP_SHA:0:12}
IMAGE_TAG=${IMAGE_TAG:-app-$SHORT_SHA}
IMAGE="$IMAGE_REPOSITORY:$IMAGE_TAG"
REMOTE_ENV_DIR=$(dirname "$REMOTE_ENV_FILE")

assert_safe_word() {
  label=$1
  value=$2
  case "$value" in
    ''|*[!A-Za-z0-9@%+=:,./_-]*)
      echo "Nilai $label mengandung karakter yang tidak aman untuk remote shell: $value" >&2
      exit 2
      ;;
  esac
}

assert_safe_word VPS_HOST "$VPS_HOST"
assert_safe_word IMAGE "$IMAGE"
assert_safe_word IMAGE_REPOSITORY "$IMAGE_REPOSITORY"
assert_safe_word CONTAINER_NAME "$CONTAINER_NAME"
assert_safe_word NETWORK_NAME "$NETWORK_NAME"
assert_safe_word DATA_VOLUME "$DATA_VOLUME"
assert_safe_word REMOTE_ENV_FILE "$REMOTE_ENV_FILE"
assert_safe_word REMOTE_ENV_DIR "$REMOTE_ENV_DIR"

build_context_dir=
cleanup() {
  if [ -n "$build_context_dir" ] && [ -d "$build_context_dir" ]; then
    rm -rf -- "$build_context_dir"
  fi
}
trap cleanup EXIT

upload_image() {
  echo "==> Menyiapkan build context dari commit $APP_SHA"
  build_context_dir=$(mktemp -d "${TMPDIR:-/tmp}/kasrt-build.XXXXXX")
  git archive "$APP_SHA" | tar -x -C "$build_context_dir"

  echo "==> Build $IMAGE untuk linux/amd64"
  docker buildx build --platform linux/amd64 -t "$IMAGE" --load "$build_context_dir"

  echo "==> Transfer image ke $VPS_HOST"
  docker save "$IMAGE" | gzip | ssh "$VPS_HOST" 'docker load'
}

remote_caddy_ip() {
  ssh "$VPS_HOST" "docker network inspect '$NETWORK_NAME' --format '{{range .Containers}}{{if eq .Name \"caddy\"}}{{.IPv4Address}}{{end}}{{end}}' | cut -d/ -f1"
}

write_remote_env() {
  caddy_ip=$1
  printf 'NODE_ENV=production\nPORT=3000\nDB_PATH=/data/kas-rt.db\nTZ=Asia/Jakarta\nTRUST_PROXY_IPS=%s\n' "$caddy_ip" |
    ssh "$VPS_HOST" "umask 077; mkdir -p '$REMOTE_ENV_DIR'; cat > '$REMOTE_ENV_FILE'; chmod 600 '$REMOTE_ENV_FILE'"
}

remote_database_present() {
  ssh "$VPS_HOST" "docker run --rm --entrypoint sh -v '$DATA_VOLUME:/data:ro' '$IMAGE' -c 'test -f /data/kas-rt.db'" >/dev/null 2>&1
}

start_container() {
  echo "==> Memeriksa image remote $IMAGE"
  if ! ssh "$VPS_HOST" "docker image inspect '$IMAGE' >/dev/null 2>&1"; then
    echo "Image $IMAGE belum ada di VPS. Jalankan ./deploy.sh upload dulu." >&2
    exit 1
  fi

  caddy_ip=$(remote_caddy_ip)
  if ! [[ $caddy_ip =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
    echo "IP Caddy di network $NETWORK_NAME tidak ditemukan atau tidak valid: $caddy_ip" >&2
    exit 1
  fi
  echo "==> TRUST_PROXY_IPS dibatasi ke Caddy $caddy_ip"
  write_remote_env "$caddy_ip"

  ssh "$VPS_HOST" "docker network create '$NETWORK_NAME' >/dev/null 2>&1 || true; docker volume create '$DATA_VOLUME' >/dev/null"

  if ! remote_database_present && [ "$ALLOW_EMPTY_DATABASE" != yes ]; then
    echo "Volume $DATA_VOLUME tidak berisi /data/kas-rt.db. Migrasikan DB dulu, atau set ALLOW_EMPTY_DATABASE=yes bila sengaja membuat DB baru." >&2
    exit 1
  fi

  previous_image=$(ssh "$VPS_HOST" "docker inspect --format '{{.Image}}' '$CONTAINER_NAME' 2>/dev/null || true")
  if [ -n "$previous_image" ]; then
    echo "==> Menyimpan image container sebelumnya sebagai $IMAGE_REPOSITORY:rollback"
    ssh "$VPS_HOST" "docker tag '$previous_image' '$IMAGE_REPOSITORY:rollback'"
  fi

  echo "==> Mengganti container $CONTAINER_NAME tanpa menghapus volume $DATA_VOLUME"
  ssh "$VPS_HOST" "docker rm -f '$CONTAINER_NAME' >/dev/null 2>&1 || true"
  ssh "$VPS_HOST" "docker run -d --name '$CONTAINER_NAME' --network '$NETWORK_NAME' --restart unless-stopped --env-file '$REMOTE_ENV_FILE' -v '$DATA_VOLUME:/data' '$IMAGE' >/dev/null"

  echo "==> Menunggu health check HTTP lokal container"
  healthy=0
  for _ in $(seq 1 30); do
    if ssh "$VPS_HOST" "docker exec '$CONTAINER_NAME' sh -c 'wget -qO- http://127.0.0.1:3000/ >/dev/null'" >/dev/null 2>&1; then
      healthy=1
      break
    fi
    sleep 1
  done

  if [ "$healthy" != 1 ]; then
    echo "Container tidak sehat setelah 30 detik. Log terakhir:" >&2
    ssh "$VPS_HOST" "docker logs '$CONTAINER_NAME' --tail 30" >&2 || true
    exit 1
  fi

  echo "==> Deploy aplikasi selesai"
  echo "commit=$APP_SHA image=$IMAGE container=$CONTAINER_NAME volume=$DATA_VOLUME"
  ssh "$VPS_HOST" "docker ps --filter 'name=$CONTAINER_NAME' --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'"
}

case "$action" in
  upload) upload_image ;;
  start) start_container ;;
  all) upload_image; start_container ;;
esac
