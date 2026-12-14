resolve_physical_path() (
  input=$1
  case $input in
    /*)
      current=/
      remaining=$input
      ;;
    *)
      if ! current=$(CDPATH= cd -P . 2>/dev/null && pwd -P); then
        exit 1
      fi
      remaining=$input
      ;;
  esac

  suffix=
  while [ -n "$remaining" ]; do
    while [ "${remaining#/}" != "$remaining" ]; do
      remaining=${remaining#/}
    done
    [ -n "$remaining" ] || break

    case $remaining in
      */*)
        component=${remaining%%/*}
        remaining=${remaining#*/}
        ;;
      *)
        component=$remaining
        remaining=
        ;;
    esac

    case $component in
      ''|.) continue ;;
    esac

    if [ -n "$suffix" ]; then
      if [ "$component" = '..' ]; then
        exit 1
      fi
      suffix="$suffix/$component"
      continue
    fi

    if [ "$component" = '..' ]; then
      if ! next=$(CDPATH= cd -P "$current/.." 2>/dev/null && pwd -P); then
        exit 1
      fi
      current=$next
      continue
    fi

    if [ "$current" = '/' ]; then
      candidate="/$component"
    else
      candidate="$current/$component"
    fi

    if [ -d "$candidate" ]; then
      if ! next=$(CDPATH= cd -P "$candidate" 2>/dev/null && pwd -P); then
        exit 1
      fi
      current=$next
    elif [ -e "$candidate" ] || [ -L "$candidate" ]; then
      exit 1
    else
      suffix=$component
    fi
  done

  if [ -n "$suffix" ]; then
    if [ "$current" = '/' ]; then
      printf '/%s\n' "$suffix"
    else
      printf '%s/%s\n' "$current" "$suffix"
    fi
  else
    printf '%s\n' "$current"
  fi
)

assert_backup_outside_repo() {
  backup_path=$1
  repo_path=$2
  case $backup_path in
    "$repo_path"|"$repo_path"/*)
      return 1
      ;;
  esac
  return 0
}

backup_directory_mode() {
  if mode=$(stat -c %a "$1" 2>/dev/null); then
    printf '%s\n' "$mode"
    return 0
  fi
  if mode=$(stat -f %Lp "$1" 2>/dev/null); then
    printf '%s\n' "$mode"
    return 0
  fi
  return 1
}

prepare_backup_directory() {
  backup_dir=$1

  if [ -e "$backup_dir" ] || [ -L "$backup_dir" ]; then
    if [ ! -d "$backup_dir" ]; then
      printf 'Direktori backup tidak tersedia: %s\n' "$backup_dir" >&2
      return 1
    fi
  else
    if ! (umask 077; mkdir -p "$backup_dir"); then
      printf 'Direktori backup tidak dapat dibuat: %s\n' "$backup_dir" >&2
      return 1
    fi
  fi

  if ! mode=$(backup_directory_mode "$backup_dir"); then
    printf 'Permission direktori backup tidak dapat dipastikan: %s\n' "$backup_dir" >&2
    return 1
  fi
  case $mode in
    ''|*[!0-9]*)
      printf 'Permission direktori backup tidak dapat dipastikan: %s\n' "$backup_dir" >&2
      return 1
      ;;
  esac

  if [ $((0$mode & 077)) -ne 0 ]; then
    printf 'Peringatan: direktori backup %s dapat diakses group/other (mode %s).\n' "$backup_dir" "$mode" >&2
  fi
  return 0
}
