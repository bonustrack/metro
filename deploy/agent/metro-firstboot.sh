#!/bin/sh
set -eu

metro=/var/lib/metro/.npm-global/bin/metro
owner_file=/var/lib/metro/.metro/agents/.owner
url_file=/etc/metro-public-url

if [ ! -x "$metro" ] || [ ! -s "$owner_file" ]; then
  echo "metro-firstboot: no metro install or owner yet, nothing to do"
  exit 0
fi
if [ -f /etc/systemd/system/metro.service ] && [ -x /usr/local/lib/metro/root-helper ] && [ -f /etc/sudoers.d/metro ]; then
  echo "metro-firstboot: the service and the root side are in place"
  exit 0
fi

if [ ! -s "$url_file" ]; then
  echo "metro-firstboot: $url_file is missing, so this sandbox has no address; start it with agent.sh" >&2
  exit 1
fi

echo "metro-firstboot: installing metro's service and root side"
"$metro" service install --owner "$(cat "$owner_file")" --public-url "$(cat "$url_file")" --user metro
systemctl daemon-reload
systemctl enable --now metro.service
