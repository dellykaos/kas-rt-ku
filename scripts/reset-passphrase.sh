#!/bin/sh
set -eu

username='bendahara'
recover=0
while [ "$#" -gt 0 ]; do
  case $1 in
    --username)
      [ "$#" -ge 2 ] || { echo '--username wajib diisi.' >&2; exit 2; }
      username=$2
      shift 2
      ;;
    --username=*)
      username=${1#--username=}
      shift
      ;;
    --recover-bendahara)
      recover=1
      shift
      ;;
    *)
      echo "Argumen tidak dikenal: $1." >&2
      exit 2
      ;;
  esac
done
case $username in
  *[!A-Za-z0-9._-]*|'')
    echo 'Username tidak valid.' >&2
    exit 2
    ;;
esac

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
BACKUP_DIR=$backup_dir_physical

printf 'Reset passphrase user %s pada volume %s.\n' "$username" "$VOLUME_NAME"
printf 'Sesi login user tersebut akan dihapus. Backup dibuat di %s sebelum perubahan.\n' "$BACKUP_DIR"
printf 'Ketik RESET untuk melanjutkan: '
IFS= read -r confirmation

if [ "$confirmation" != 'RESET' ]; then
  echo 'Reset passphrase dibatalkan: konfirmasi tidak cocok.' >&2
  exit 1
fi

if ! docker volume inspect "$VOLUME_NAME" >/dev/null 2>&1; then
  printf 'Volume %s tidak ditemukan atau Docker tidak tersedia. Periksa VOLUME_NAME.\n' "$VOLUME_NAME" >&2
  exit 1
fi

BACKUP_DIR="$BACKUP_DIR" VOLUME_NAME="$VOLUME_NAME" "$project_dir/scripts/backup.sh"

app_was_running=0
restart_app() {
  if [ "$app_was_running" -eq 1 ]; then
    if docker compose -f "$compose_file" start app >/dev/null 2>&1; then
      app_was_running=0
    else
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

if [ "$recover" -eq 1 ]; then
  helper_args="--username $username --recover-bendahara"
else
  helper_args="--username $username"
fi

set +e
docker compose -f "$compose_file" run --rm --no-deps \
  -v "$VOLUME_NAME:/data" \
  app node dist/server/cli/reset-passphrase.js $helper_args
helper_status=$?
set -e

restart_status=0
if [ "$app_was_running" -eq 1 ]; then
  set +e
  docker compose -f "$compose_file" start app >/dev/null
  restart_status=$?
  set -e
  app_was_running=0
  if [ "$restart_status" -ne 0 ]; then
    if [ "$helper_status" -eq 0 ]; then
      echo 'Reset database sudah commit, tetapi service app gagal dijalankan kembali. Jalankan docker compose start app secara manual.' >&2
    else
      echo 'Reset database tidak selesai dan service app gagal dijalankan kembali. Jalankan docker compose start app secara manual.' >&2
    fi
  fi
fi

if [ "$restart_status" -ne 0 ]; then
  exit 1
fi
if [ "$helper_status" -ne 0 ]; then
  exit "$helper_status"
fi
