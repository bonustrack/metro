#!/usr/bin/env bash
set -euo pipefail

SERVER="${METRO_SERVER:-ubuntu@195.15.202.75}"

if [ $# -lt 2 ]; then
  echo "Usage: move-channel.sh <agent> <station> [sign-in address]" >&2
  echo "Copy the address of the connector's sign-in page first: without a third argument it is read from the clipboard." >&2
  exit 2
fi

agent="$1"
station="$2"
address="${3:-$(pbpaste)}"
here="$(cd "$(dirname "$0")" && pwd)"

[[ "$agent" =~ ^[a-z0-9-]+$ ]] || { echo "That is not an agent name." >&2; exit 2; }
[[ "$station" =~ ^[a-z-]+$ ]] || { echo "That is not a channel name." >&2; exit 2; }
[[ "$address" =~ ^https://[^[:space:]]+$ ]] || { echo "That is not one web address. Copy the address of the sign-in page again." >&2; exit 2; }

back="$( { printf '%s\n' "$address"; cat "$here/move-channel.py"; } | ssh -o BatchMode=yes "$SERVER" \
  "IFS= read -r address; export address; exec sudo -n --preserve-env=address python3 -I - $agent $station")"

[[ "$back" == https://api.metro.box/api/connectors/callback\?* ]] || { echo "The connector did not send back to Metro." >&2; exit 1; }
open "$back"
echo "Signed in. Metro opens in your browser to finish. The channel of $agent is unchanged: turn off Receive messages there before you turn on the connector's events."
