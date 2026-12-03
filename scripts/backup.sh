#!/bin/sh
set -eu

VOLUME_NAME=${VOLUME_NAME:-kasrt-data}
BACKUP_DIR=${BACKUP_DIR:-$PWD}
ALPINE_IMAGE=${ALPINE_IMAGE:-alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf}

script_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
project_dir=$(dirname "$script_dir")
compose_file="$project_dir/docker-compose.yml"

mkdir -p "$BACKUP_DIR"
backup_dir_abs=$(CDPATH= cd "$BACKUP_DIR" && pwd)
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
  tar czf "/backup/$archive_name" -C /data .

printf 'Backup dibuat: %s\n' "$archive_path"
