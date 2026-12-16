#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: agent.sh start <name> <node name> <memory, for example 3g>" >&2
  echo "       agent.sh own <name>    (after copying a server's files in: give them to metro and agent)" >&2
  exit 2
}
action=${1:-}; name=${2:-}
image=${AGENT_IMAGE:-ghcr.io/bonustrack/metro-agent:latest}
[[ $action =~ ^(start|own)$ ]] || usage
[[ $name =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] || { echo "agent: the name must be lowercase letters, digits and dashes" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "agent: run as root" >&2; exit 2; }
home=/srv/agents/$name

ids() { docker run --rm --entrypoint id "$image" -u "$1" | tr -d '\n'; printf ':'; docker run --rm --entrypoint id "$image" -g "$1"; }

seed() {
  [ -n "$(ls -A "$home/$1")" ] || docker run --rm --entrypoint tar "$image" -C "$2" -c . | tar -C "$home/$1" -x
}

own() {
  chown -R "$(ids metro)" "$home/metro"
  chown -R "$(ids agent)" "$home/agent"
  chmod 711 "$home/metro" "$home/agent"
}

if [ "$action" = own ]; then
  own
  echo "agent: $home belongs to metro and agent again"
  exit 0
fi

node=${3:-}; memory=${4:-}
[[ $node =~ ^metro-[a-z0-9-]{1,40}$ ]] || { echo "agent: the node name looks like metro-abc123" >&2; exit 2; }
[[ $memory =~ ^[0-9]+[mg]$ ]] || { echo "agent: the memory looks like 3g or 512m" >&2; exit 2; }
if [ "$(docker inspect -f '{{.State.Running}}' "agent-$name" 2>/dev/null)" = true ]; then
  echo "agent: agent-$name is running; stop it first (docker stop -t 60 agent-$name), then start it again" >&2
  exit 1
fi

fresh=no
[ -d "$home" ] || fresh=yes
install -d -m 700 "$home"
for dir in metro agent tailscale cron units; do install -d "$home/$dir"; done
seed units /etc/systemd/system
seed cron /var/spool/cron
[ "$fresh" = no ] || own
install -m 644 /run/systemd/resolve/resolv.conf "$home/resolv.conf"

docker rm "agent-$name" >/dev/null 2>&1 || true
docker run -d \
  --name "agent-$name" \
  --hostname "$node" \
  --runtime runsc-agent \
  --cap-add SYS_ADMIN --cap-add NET_ADMIN \
  --network agents \
  --restart always \
  --memory "$memory" --memory-swap "$memory" \
  --tmpfs /run --tmpfs /run/lock \
  -v "$home/metro:/var/lib/metro" \
  -v "$home/agent:/home/agent" \
  -v "$home/tailscale:/var/lib/tailscale" \
  -v "$home/cron:/var/spool/cron" \
  -v "$home/units:/etc/systemd/system" \
  -v "$home/resolv.conf:/etc/resolv.conf:ro" \
  "$image" >/dev/null
echo "agent: agent-$name runs $image with $memory"
