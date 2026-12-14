#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo 'Pemakaian: scripts/restore.sh <file-backup.tar.gz>' >&2
  exit 2
fi

VOLUME_NAME=${VOLUME_NAME:-kasrt-data}
BACKUP_DIR=${BACKUP_DIR:-$HOME/kasrt-backups}
ALPINE_IMAGE=${ALPINE_IMAGE:-alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf}
archive_input=$1

script_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
project_dir=$(dirname "$script_dir")
compose_file="$project_dir/docker-compose.yml"
. "$script_dir/backup-common.sh"

case $archive_input in
  /*) archive_abs=$archive_input ;;
  *) archive_abs="$PWD/$archive_input" ;;
esac

if [ ! -f "$archive_abs" ]; then
  echo "Arsip backup tidak ditemukan: $archive_input" >&2
  exit 2
fi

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
if ! assert_backup_outside_repo "$backup_dir_abs" "$repo_dir_physical"; then
  echo 'Direktori backup harus berada di luar repo.' >&2
  exit 2
fi

archive_dir=$(CDPATH= cd -P "$(dirname "$archive_abs")" && pwd -P)
archive_file=$(basename "$archive_abs")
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
    archive_path=$1
    safety_path=$2
    umask 077
    tar czf "$safety_path" -C /data .
    chmod 600 "$safety_path"
    find /data -mindepth 1 -delete
    tar xzf "$archive_path" -C /data
    chown -R 1000:1000 /data
  ' sh "/restore/$archive_file" "/backup/$safety_name"

if [ "$app_was_running" -eq 1 ]; then
  docker compose -f "$compose_file" start app >/dev/null
fi

printf 'Restore selesai ke volume %s.\n' "$VOLUME_NAME"
printf 'Salinan data sebelum restore: %s/%s\n' "$backup_dir_abs" "$safety_name"
