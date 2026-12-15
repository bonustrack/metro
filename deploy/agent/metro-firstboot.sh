#!/bin/sh
set -eu

metro=/var/lib/metro/.npm-global/bin/metro
owner_file=/var/lib/metro/.metro/agents/.owner

if [ ! -x "$metro" ] || [ ! -s "$owner_file" ]; then
  echo "metro-firstboot: no metro install or owner yet, nothing to do"
  exit 0
fi
if [ -f /etc/systemd/system/metro.service ] && [ -x /usr/local/lib/metro/root-helper ] && [ -f /etc/sudoers.d/metro ]; then
  echo "metro-firstboot: the service and the root side are in place"
  exit 0
fi

for _ in $(seq 1 60); do
  tailscale status >/dev/null 2>&1 && break
  sleep 2
done

echo "metro-firstboot: installing metro's service and root side"
"$metro" service install --owner "$(cat "$owner_file")" --user metro
systemctl daemon-reload
systemctl enable --now metro.service
