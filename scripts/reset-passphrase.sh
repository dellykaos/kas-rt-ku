#!/bin/sh
set -eu

if [ "$#" -ne 0 ]; then
  echo 'Reset passphrase tidak menerima argumen.' >&2
  exit 2
fi

if [ "${PASSPHRASE+x}" = 'x' ] || [ "${KASRT_PASSPHRASE+x}" = 'x' ] || \
  [ "${KASRT_RESET_PASSPHRASE+x}" = 'x' ] || [ "${RESET_PASSPHRASE+x}" = 'x' ]; then
  echo 'Passphrase tidak boleh diberikan lewat variabel lingkungan.' >&2
  exit 2
fi

if [ ! -t 0 ]; then
  echo 'Reset passphrase harus dijalankan interaktif di TTY.' >&2
  exit 2
fi

VOLUME_NAME=${VOLUME_NAME:-kasrt-data}
BACKUP_DIR=${BACKUP_DIR:-$HOME/kasrt-backups}

volume_name_valid=1
case $VOLUME_NAME in
  [A-Za-z0-9]*) ;;
  *) volume_name_valid=0 ;;
esac
case $VOLUME_NAME in
  *[!A-Za-z0-9_.-]*) volume_name_valid=0 ;;
esac
if [ "$volume_name_valid" -eq 0 ]; then
  echo 'Nama volume tidak valid.' >&2
  exit 2
fi

script_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
project_dir=$(dirname "$script_dir")
compose_file="$project_dir/docker-compose.yml"

printf 'Reset passphrase user bendahara pada volume %s.\n' "$VOLUME_NAME"
printf 'Semua sesi login akan dihapus. Backup dibuat di %s sebelum perubahan.\n' "$BACKUP_DIR"
printf 'Ketik RESET untuk melanjutkan: '
IFS= read -r confirmation

if [ "$confirmation" != 'RESET' ]; then
  echo 'Reset passphrase dibatalkan: konfirmasi tidak cocok.' >&2
  exit 1
fi

BACKUP_DIR="$BACKUP_DIR" VOLUME_NAME="$VOLUME_NAME" "$project_dir/scripts/backup.sh"

app_was_running=0
restart_app() {
  if [ "$app_was_running" -eq 1 ]; then
    if ! docker compose -f "$compose_file" start app >/dev/null; then
      echo 'Peringatan: service app gagal dijalankan kembali.' >&2
    fi
  fi
}
trap restart_app EXIT

if [ "$VOLUME_NAME" = 'kasrt-data' ] && [ -f "$compose_file" ] && \
  docker compose -f "$compose_file" ps --status running --services 2>/dev/null | grep -qx 'app'; then
  app_was_running=1
  docker compose -f "$compose_file" stop app >/dev/null
fi

docker compose -f "$compose_file" run --rm --no-deps \
  -v "$VOLUME_NAME:/data" \
  app node dist/server/cli/reset-passphrase.js
