#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo 'Pemakaian: scripts/restore.sh <file-backup.tar.gz>' >&2
  exit 2
fi

VOLUME_NAME=${VOLUME_NAME:-kasrt-data}
BACKUP_DIR=${BACKUP_DIR:-$PWD}
ALPINE_IMAGE=${ALPINE_IMAGE:-alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf}
archive_input=$1

script_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
project_dir=$(dirname "$script_dir")
compose_file="$project_dir/docker-compose.yml"

case $archive_input in
  /*) archive_abs=$archive_input ;;
  *) archive_abs="$PWD/$archive_input" ;;
esac

if [ ! -f "$archive_abs" ]; then
  echo "Arsip backup tidak ditemukan: $archive_input" >&2
  exit 2
fi

archive_dir=$(CDPATH= cd "$(dirname "$archive_abs")" && pwd)
archive_file=$(basename "$archive_abs")
mkdir -p "$BACKUP_DIR"
backup_dir_abs=$(CDPATH= cd "$BACKUP_DIR" && pwd)
timestamp=$(date +%Y%m%d-%H%M%S)-$$
safety_name="kasrt-pre-restore-$timestamp.tar.gz"

printf 'Restore akan MENIMPA seluruh isi volume %s.\n' "$VOLUME_NAME"
printf 'Salinan data sekarang akan dibuat di %s/%s.\n' "$backup_dir_abs" "$safety_name"
printf 'Ketik RESTORE untuk melanjutkan: '
IFS= read -r confirmation

if [ "$confirmation" != 'RESTORE' ]; then
  echo 'Restore dibatalkan: konfirmasi tidak cocok.' >&2
  exit 1
fi

app_was_running=0
if [ "$VOLUME_NAME" = 'kasrt-data' ] && [ -f "$compose_file" ] && \
  docker compose -f "$compose_file" ps --status running --services 2>/dev/null | grep -qx 'app'; then
  docker compose -f "$compose_file" stop app >/dev/null
  app_was_running=1
fi

docker run --rm \
  -v "$VOLUME_NAME:/data" \
  -v "$archive_dir:/restore:ro" \
  -v "$backup_dir_abs:/backup" \
  "$ALPINE_IMAGE" \
  sh -c '
    set -eu
    archive_file=$1
    safety_name=$2
    tar czf "/backup/$safety_name" -C /data .
    find /data -mindepth 1 -delete
    tar xzf "/restore/$archive_file" -C /data
    chown -R 1000:1000 /data
  ' sh "$archive_file" "$safety_name"

if [ "$app_was_running" -eq 1 ]; then
  docker compose -f "$compose_file" start app >/dev/null
fi

printf 'Restore selesai ke volume %s.\n' "$VOLUME_NAME"
printf 'Salinan data sebelum restore: %s/%s\n' "$backup_dir_abs" "$safety_name"
