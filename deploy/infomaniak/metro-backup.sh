#!/usr/bin/env bash
set -euo pipefail

conf=/etc/metro-backup
[ "$(id -u)" -eq 0 ] || { echo "metro-backup: run it with sudo" >&2; exit 2; }
[ -r "$conf/env" ] || { echo "metro-backup: not set up yet, run metro-backup-setup" >&2; exit 2; }
set -a
. "$conf/env"
RESTIC_CACHE_DIR=/var/cache/metro-backup
set +a

if [ "${1:-}" = restic ]; then
  shift
  exec restic "$@"
fi
[ $# -eq 0 ] || { echo "usage: metro-backup [restic <arguments>]" >&2; exit 2; }

status=0
restic backup --exclude-caches /etc/metro /srv/metro /srv/agents || status=$?
if [ "$status" -eq 3 ]; then
  echo "metro-backup: some files changed or vanished while they were read; the snapshot holds everything else"
elif [ "$status" -ne 0 ]; then
  exit "$status"
fi
restic forget --keep-daily 7 --keep-weekly 4 --prune
restic check --read-data-subset 1%
