#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: move-out.sh key < <the server's pinned host key lines>" >&2
  echo "       move-out.sh copy <user@server:/srv/agents/name>" >&2
  echo "       move-out.sh stop" >&2
  echo "       move-out.sh verify <user@server:/srv/agents/name>" >&2
  exit 2
}
[ "$(id -u)" = 0 ] || { echo "move-out: run as root" >&2; exit 2; }
dir=/root/metro-move
action=${1:-}; dest=${2:-}
case $action in
  key | stop) ;;
  copy | verify) [[ $dest =~ ^[a-z_][a-z0-9_-]*@[0-9a-zA-Z.:-]+:/srv/agents/[a-z0-9][a-z0-9-]{0,30}$ ]] || usage ;;
  *) usage ;;
esac

ssh_cmd="ssh -i $dir/key -o UserKnownHostsFile=$dir/known_hosts -o StrictHostKeyChecking=yes -o BatchMode=yes -o ServerAliveInterval=30"

agent_timers() {
  local timer unit
  for timer in /etc/systemd/system/*.timer; do
    [ -f "$timer" ] || continue
    unit=$(systemctl show -p Unit --value "${timer##*/}")
    [ "$(systemctl show -p User --value "$unit")" = agent ] && echo "${timer##*/}"
  done
  return 0
}

job_files() {
  local timer service
  for timer in $(agent_timers); do
    service=$(systemctl show -p Unit --value "$timer")
    echo "$timer"
    [ ! -L "timers.target.wants/$timer" ] || echo "timers.target.wants/$timer"
    for unit in "$service" $(systemctl show -p OnFailure --value "$service"); do
      [[ $unit != *@*.* ]] || [ -f "$unit" ] || unit="${unit%%@*}@.${unit##*.}"
      [ ! -f "$unit" ] || echo "$unit"
      [ ! -d "$unit.d" ] || echo "$unit.d"
    done
  done
}

sync_all() {
  local dry=$1 rc=0
  shift
  run() { echo "move-out: $1"; shift; rsync -aHAX --numeric-ids -e "$ssh_cmd" --rsync-path="sudo rsync" "$@" || rc=1; }
  run /var/lib/metro "$@" --delete --exclude=/.metro/runtime/node_modules --exclude=/.bun /var/lib/metro/ "$dest/metro/"
  run /home/agent "$@" --delete --exclude=/.metro/sdk-runner/node_modules /home/agent/ "$dest/agent/"
  if [ -f /var/spool/cron/crontabs/agent ]; then
    run "the agent's crontab" "$@" --mkpath /var/spool/cron/crontabs/agent "$dest/cron/crontabs/agent"
  fi
  (cd /etc/systemd/system && job_files) >"$dir/jobs"
  if [ -s "$dir/jobs" ]; then
    run "the agent's jobs: $(grep -c '\.timer$' "$dir/jobs") timers" "$@" -r --mkpath --files-from="$dir/jobs" /etc/systemd/system/ "$dest/units/"
  fi
  [ "$dry" = yes ] && return "$rc"
  for pair in /root/:root/ /home/ubuntu/:home-ubuntu/ /etc/:etc/ /usr/local/:usr-local/ /var/spool/cron/:var-spool-cron/; do
    [ -d "${pair%%:*}" ] || continue
    run "${pair%%:*} as a spare copy" "$@" --delete --mkpath --exclude=/metro-move "${pair%%:*}" "$dest/from-ec2/${pair#*:}"
  done
  return "$rc"
}

case $action in
  key)
    [ ! -t 0 ] || usage
    install -d -m 700 "$dir"
    cat >"$dir/known_hosts"
    [ -s "$dir/known_hosts" ] || { echo "move-out: no host key given" >&2; exit 1; }
    [ -f "$dir/key" ] || ssh-keygen -q -t ed25519 -N "" -C "metro-move-$(hostname)" -f "$dir/key"
    token=$(curl -fsS -m 5 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)
    ip=$(curl -fsS -m 5 -H "X-aws-ec2-metadata-token: $token" http://169.254.169.254/latest/meta-data/public-ipv4)
    echo "from=\"$ip\",restrict $(cat "$dir/key.pub")"
    ;;
  copy)
    start=$(date +%s)
    echo "move-out: this server is $(uname -m); the copy leaves out Metro's node_modules and /var/lib/metro/.bun"
    rc=0; sync_all no -z --zc=zstd --info=stats1 || rc=$?
    echo "move-out: copy ended with $rc after $(($(date +%s) - start)) s"
    exit "$rc"
    ;;
  verify)
    out=$(sync_all yes -n --checksum -i --no-motd) || { echo "$out"; echo "move-out: verify failed" >&2; exit 1; }
    diffs=$(grep -cvE '^move-out: ' <<<"$out" || true)
    grep -vE '^move-out: ' <<<"$out" | head -20 || true
    echo "move-out: $diffs differences"
    [ "$diffs" -eq 0 ]
    ;;
  stop)
    state=$(python3 - <<'PY'
import json
d = json.load(open('/home/agent/.metro/agent-status.json'))
busy = (d.get('workers', 0) > 0 or d.get('pending', 0) > 0 or d.get('approvals', 0) > 0
        or d.get('mainPhase') in ('working', 'compacting', 'approval')
        or d.get('callState') in ('started', 'accepted', 'queued', 'speaking'))
print('busy' if busy else 'idle')
PY
)
    [ "$state" = idle ] || { echo "move-out: the agent is working, nothing stopped" >&2; exit 3; }
    timers=$(agent_timers)
    systemctl disable --now --quiet metro.service
    for scope in $(systemctl list-units --type=scope --no-legend --plain | awk '/^metro-claude-/{print $1}'); do systemctl stop "$scope"; done
    for timer in $timers cron.service; do systemctl disable --now --quiet "$timer"; done
    left=$(pgrep -c -u agent || true)
    if [ "$left" -gt 0 ]; then pkill -TERM -u agent || true; sleep 5; pkill -KILL -u agent || true; fi
    echo "move-out: stopped at $(date -u +%H:%M:%S) UTC; timers off: $(echo $timers); agent processes ended: $left; metro processes left: $(pgrep -c -u metro || true); metro.service $(systemctl is-active metro.service || true)"
    ;;
esac
