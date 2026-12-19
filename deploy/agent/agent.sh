#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: agent.sh start <name> <node name> <memory, for example 3g>" >&2
  echo "       agent.sh runner <name> [CLI version]    (start or replace runner-<name>, beside a running agent-<name>)" >&2
  echo "       agent.sh version <name>    (print the CLI version installed in the agent's sandbox)" >&2
  echo "       agent.sh own <name>    (after copying a server's files in: give them to metro and agent)" >&2
  exit 2
}
action=${1:-}; name=${2:-}
image=${AGENT_IMAGE:-ghcr.io/bonustrack/metro-agent:latest}
runners=${RUNNER_REPO:-ghcr.io/bonustrack/metro-runner}
domain=${AGENT_DOMAIN:-agents.metro.box}
caddy=${CADDY_CONTAINER:-metro-caddy-1}
sites=/etc/metro/agents
[[ $action =~ ^(start|own|runner|version)$ ]] || usage
[[ $name =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] || { echo "agent: the name must be lowercase letters, digits and dashes" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "agent: run as root" >&2; exit 2; }
[[ $domain =~ ^[a-z0-9][a-z0-9.-]{1,100}[a-z0-9]$ ]] || { echo "agent: AGENT_DOMAIN does not look like a domain" >&2; exit 2; }
[[ $runners =~ ^[a-z0-9][a-z0-9./-]{1,200}$ ]] || { echo "agent: RUNNER_REPO does not look like an image name" >&2; exit 2; }
home=/srv/agents/$name

ids() {
  local from=${2:-$image}
  docker run --rm --entrypoint id "$from" -u "$1" | tr -d '\n'; printf ':'; docker run --rm --entrypoint id "$from" -g "$1"
}

running() { [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ]; }

seed() {
  docker run --rm --entrypoint tar "$image" -C "$2" -c . | tar -C "$home/$1" -x --skip-old-files
}

own() {
  chown -R "$(ids metro)" "$home/metro"
  chown -R "$(ids agent)" "$home/agent"
  chmod 711 "$home/metro" "$home/agent"
  [ ! -f "$home/cron/crontabs/agent" ] || chown "$(ids agent | cut -d: -f1)" "$home/cron/crontabs/agent"
  rm -f "$home/metro/.metro/runtime/runtime.json" "$home/agent/.metro/sdk-runner/runner.json"
}

port_of() {
  local port
  if [ -s "$home/port" ]; then cat "$home/port"; return; fi
  port=20001
  while grep -qsx "$port" /srv/agents/*/port || ss -Hltn "sport = :$port" | grep -q .; do port=$((port + 1)); done
  echo "$port" >"$home/port"
  echo "$port"
}

link_of() {
  local port base
  if [ ! -s "$home/link" ]; then
    port=$(port_of)
    [[ $port =~ ^[0-9]{5}$ ]] && [ "$port" -ge 20001 ] && [ "$port" -le 28192 ] || { echo "agent: the port $port leaves no /29 for the link in 10.250.0.0/16" >&2; exit 1; }
    base=$(((port - 20001) * 8))
    printf '10.250.%s.%s/29\n' "$((base / 256))" "$((base % 256))" >"$home/link"
  fi
  subnet=$(cat "$home/link")
  [[ $subnet =~ ^10\.250\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})/29$ ]] && [ "${BASH_REMATCH[1]}" -le 255 ] && [ "${BASH_REMATCH[2]}" -le 248 ] && [ $((BASH_REMATCH[2] % 8)) = 0 ] \
    || { echo "agent: $home/link does not hold a /29 of 10.250.0.0/16" >&2; exit 1; }
  agent_ip=10.250.${BASH_REMATCH[1]}.$((BASH_REMATCH[2] + 2))
  runner_ip=10.250.${BASH_REMATCH[1]}.$((BASH_REMATCH[2] + 3))
  agent_mac=$(printf '02:6d:0a:fa:%02x:%02x' "${BASH_REMATCH[1]}" "$((BASH_REMATCH[2] + 2))")
  runner_mac=$(printf '02:6d:0a:fa:%02x:%02x' "${BASH_REMATCH[1]}" "$((BASH_REMATCH[2] + 3))")
}

link_network() {
  local have
  if have=$(docker network inspect -f '{{.Internal}} {{range .IPAM.Config}}{{.Subnet}}{{end}}' "link-$name" 2>/dev/null); then
    [ "$have" = "true $subnet" ] || { echo "agent: link-$name is not the internal network $subnet; remove it (docker network rm link-$name) and start again" >&2; exit 1; }
    return
  fi
  docker network create --internal --subnet "$subnet" --opt com.docker.network.bridge.inhibit_ipv4=true "link-$name" >/dev/null
}

read_inside() {
  local fd opened status=1
  [ -f "$1" ] && [ ! -L "$1" ] || return 1
  exec {fd}<"$1" || return 1
  opened=/proc/$BASHPID/fd/$fd
  if [ -f "$opened" ] && [ "$(readlink "$opened")" = "$1" ]; then
    head -c "$2" <&"$fd" && status=0
  fi
  exec {fd}<&-
  return "$status"
}

valid_version() { [[ $1 =~ ^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})-beta\.(0|[1-9][0-9]{0,5})$ ]]; }

cli_version() {
  local found
  [ -d "$home" ] || { echo "agent: $home does not exist" >&2; return 1; }
  found=$(read_inside "$(realpath -e -- "$home")/metro/.npm-global/lib/node_modules/@stage-labs/metro/package.json" 65536 | jq -r '.version // empty' 2>/dev/null) || found=
  valid_version "$found" || { echo "agent: the CLI's package.json in $home/metro/.npm-global is missing, unreadable, or names no version like 0.1.0-beta.398" >&2; return 1; }
  printf '%s\n' "$found"
}

site() {
  install -d -m 755 "$sites"
  printf '%s {\n\treverse_proxy 127.0.0.1:%s {\n\t\tflush_interval -1\n\t}\n}\n' "$1" "$2" >"$sites/$name.caddy.tmp"
  mv "$sites/$name.caddy.tmp" "$sites/$name.caddy"
  if running "$caddy"; then
    docker exec "$caddy" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
  else
    echo "agent: Caddy is not running yet; it serves https://$1 once it starts" >&2
  fi
}

runner() {
  local version=$1 key owner copy picture
  running "agent-$name" || { echo "agent: agent-$name is not running; start it first" >&2; exit 1; }
  [ -n "$version" ] || version=$(cli_version)
  valid_version "$version" || { echo "agent: the version looks like 0.1.0-beta.398" >&2; exit 2; }
  key=$(realpath -e -- "$home")/metro/.metro/agents/runner-key
  [ -f "$key" ] || { echo "agent: $key is missing; the agent's daemon writes it once its CLI has runners" >&2; exit 1; }
  [ -s "$home/link" ] || { echo "agent: agent-$name has no link yet: docker stop -t 60 agent-$name, then agent.sh start $name <node name> <memory>" >&2; exit 1; }
  link_of
  [ "$(docker inspect -f "{{with index .NetworkSettings.Networks \"link-$name\"}}{{.IPAddress}}{{end}}" "agent-$name")" = "$agent_ip" ] \
    || { echo "agent: agent-$name started before its link: docker stop -t 60 agent-$name, then agent.sh start $name <node name> <memory>" >&2; exit 1; }
  picture=$runners:$version
  docker image inspect "$picture" >/dev/null 2>&1 || docker pull --quiet "$picture" >/dev/null
  owner=$(ids runner "$picture")
  [[ $owner =~ ^[1-9][0-9]*:[1-9][0-9]*$ ]] || { echo "agent: $picture has no runner user" >&2; exit 1; }
  install -d -m 700 "$home/runner" "$home/runner-config"
  [ "$(stat -c %u:%g "$home/runner")" = "$owner" ] || chown -R "$owner" "$home/runner"
  copy=$(mktemp "$home/runner-config/key.XXXXXX")
  if ! read_inside "$key" 4097 >"$copy" || [ ! -s "$copy" ] || [ "$(stat -c %s "$copy")" -gt 4096 ]; then
    rm -f "$copy"
    echo "agent: $key is not a regular file of at most 4096 bytes inside the agent's folder" >&2
    exit 1
  fi
  chown "$owner" "$copy"
  chmod 400 "$copy"
  mv -f "$copy" "$home/runner-config/key"
  docker stop -t 30 "runner-$name" >/dev/null 2>&1 || true
  docker rm -f "runner-$name" >/dev/null 2>&1 || true
  docker run -d \
    --name "runner-$name" \
    --runtime runsc-agent \
    --network "name=link-$name,ip=$runner_ip,mac-address=$runner_mac" \
    --restart always \
    --memory 1g --memory-swap 1g \
    --cap-drop ALL --security-opt no-new-privileges \
    -v "$home/runner:/home/runner" \
    -v "$home/runner-config/key:/etc/metro-runner/key:ro" \
    -e "METRO_RUNNER_DAEMON=http://$agent_ip:8420" \
    -e METRO_AGENT_HOME=/home/agent \
    "$picture" >/dev/null
  echo "agent: runner-$name runs $picture at $runner_ip on link-$name, its daemon at http://$agent_ip:8420"
}

case $action in
  own)
    own
    echo "agent: $home belongs to metro and agent again"
    exit 0
    ;;
  version)
    cli_version
    exit 0
    ;;
  runner)
    runner "${3:-}"
    exit 0
    ;;
esac

node=${3:-}; memory=${4:-}
[[ $node =~ ^metro-[a-z0-9-]{1,40}$ ]] || { echo "agent: the node name looks like metro-abc123" >&2; exit 2; }
[[ $memory =~ ^[0-9]+[mg]$ ]] || { echo "agent: the memory looks like 3g or 512m" >&2; exit 2; }
if running "agent-$name"; then
  echo "agent: agent-$name is running; stop it first (docker stop -t 60 agent-$name), then start it again" >&2
  exit 1
fi
docker pull --quiet "$image" >/dev/null 2>&1 || echo "agent: could not pull $image; starting the copy this server has" >&2

fresh=no
[ -d "$home" ] || fresh=yes
install -d -m 700 "$home"
for dir in metro agent cron units; do install -d "$home/$dir"; done
seed units /etc/systemd/system
seed cron /var/spool/cron
[ "$fresh" = no ] || own
install -m 644 /run/systemd/resolve/resolv.conf "$home/resolv.conf"
address=$node.$domain
port=$(port_of)
link_of
link_network
printf 'https://%s\n' "$address" >"$home/public-url"
printf 'http://%s:8421\n' "$runner_ip" >"$home/runner-url"
chmod 644 "$home/public-url" "$home/runner-url"

docker rm "agent-$name" >/dev/null 2>&1 || true
docker run -d \
  --name "agent-$name" \
  --hostname "$node" \
  --runtime runsc-agent \
  --cap-add SYS_ADMIN --cap-add NET_ADMIN \
  --network name=agents \
  --network "name=link-$name,ip=$agent_ip,mac-address=$agent_mac" \
  --publish "127.0.0.1:$port:8420" \
  --restart always \
  --memory "$memory" --memory-swap "$memory" \
  --tmpfs /run --tmpfs /run/lock \
  -v "$home/metro:/var/lib/metro" \
  -v "$home/agent:/home/agent" \
  -v "$home/cron:/var/spool/cron" \
  -v "$home/units:/etc/systemd/system" \
  -v "$home/resolv.conf:/etc/resolv.conf:ro" \
  -v "$home/public-url:/etc/metro-public-url:ro" \
  -v "$home/runner-url:/etc/metro-runner-url:ro" \
  "$image" >/dev/null
site "$address" "$port"
echo "agent: agent-$name runs $image with $memory at https://$address (127.0.0.1:$port), its runner's link at $agent_ip"
