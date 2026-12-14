#!/bin/sh
set -eu

VOLUME_NAME=${VOLUME_NAME:-kasrt-data}
BACKUP_DIR=${BACKUP_DIR:-$HOME/kasrt-backups}
ALPINE_IMAGE=${ALPINE_IMAGE:-alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf}

script_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
project_dir=$(dirname "$script_dir")
compose_file="$project_dir/docker-compose.yml"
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

if ! docker volume inspect "$VOLUME_NAME" >/dev/null 2>&1; then
  printf 'Volume %s tidak ditemukan atau Docker tidak tersedia. Periksa VOLUME_NAME.\n' "$VOLUME_NAME" >&2
  exit 1
fi

if ! prepare_backup_directory "$backup_dir_physical"; then
  exit 1
fi
if ! backup_dir_abs=$(resolve_physical_path "$backup_dir_physical"); then
  echo 'Lokasi direktori backup tidak dapat dipastikan.' >&2
  exit 2
fi
if ! assert_backup_outside_repo "$backup_dir_abs" "$repo_dir_physical"; then
  echo 'Direktori backup harus berada di luar repo.' >&2
  exit 2
fi

timestamp=$(date +%Y%m%d-%H%M%S)-$$
archive_name="kasrt-backup-$timestamp.tar.gz"
archive_path="$backup_dir_abs/$archive_name"

paused=0
if [ "$VOLUME_NAME" = 'kasrt-data' ] && [ -f "$compose_file" ] && \
  docker compose -f "$compose_file" ps --status running --services 2>/dev/null | grep -qx 'app'; then
  docker compose -f "$compose_file" pause app >/dev/null
  paused=1
fi

unpause_app() {
  if [ "$paused" -eq 1 ]; then
    docker compose -f "$compose_file" unpause app >/dev/null 2>&1 || true
  fi
}
trap unpause_app EXIT

docker run --rm \
  -v "$VOLUME_NAME:/data:ro" \
  -v "$backup_dir_abs:/backup" \
  "$ALPINE_IMAGE" \
  sh -c '
    set -eu
    archive_path=$1
    umask 077
    tar czf "$archive_path" -C /data .
    chmod 600 "$archive_path"
  ' sh "/backup/$archive_name"

printf 'Backup dibuat: %s\n' "$archive_path"
