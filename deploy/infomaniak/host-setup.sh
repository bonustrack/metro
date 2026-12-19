#!/usr/bin/env bash
set -euo pipefail

disk=${1:?usage: host-setup.sh <data volume device, for example /dev/sdb>}
[ "$(id -u)" = 0 ] || { echo "host-setup: run as root" >&2; exit 2; }
[ -b "$disk" ] || { echo "host-setup: $disk is not a block device" >&2; exit 2; }
export DEBIAN_FRONTEND=noninteractive

echo "host-setup: packages"
apt-get -o DPkg::Lock::Timeout=600 update -y
apt-get -o DPkg::Lock::Timeout=600 install -y ca-certificates curl gnupg iptables jq restic

echo "host-setup: data volume at /srv"
if ! blkid "$disk" >/dev/null 2>&1; then mkfs.ext4 -q -L metro-data "$disk"; fi
mkdir -p /srv
grep -q ' /srv ' /etc/fstab || echo "LABEL=metro-data /srv ext4 defaults,nofail 0 2" >> /etc/fstab
mountpoint -q /srv || mount /srv

echo "host-setup: Docker"
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list

echo "host-setup: gVisor"
curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor --yes -o /usr/share/keyrings/gvisor-archive-keyring.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" > /etc/apt/sources.list.d/gvisor.list
cat > /etc/apt/apt.conf.d/52unattended-upgrades-gvisor <<'EOF'
Unattended-Upgrade::Origins-Pattern {
        "origin=Google,archive=release,site=storage.googleapis.com";
};
EOF

apt-get -o DPkg::Lock::Timeout=600 update -y
apt-get -o DPkg::Lock::Timeout=600 install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin runsc

mtu=$(ip -j route get 1.1.1.1 | jq -r '.[0].dev' | xargs -I{} cat /sys/class/net/{}/mtu)
mkdir -p /srv/docker
jq -n --argjson mtu "$mtu" '{
  "data-root": "/srv/docker",
  "log-driver": "journald",
  "mtu": $mtu,
  "default-network-opts": {"bridge": {"com.docker.network.driver.mtu": ($mtu | tostring)}},
  "runtimes": {"runsc-agent": {"path": "/usr/bin/runsc", "runtimeArgs": ["--platform=systrap", "--allow-suid", "--in-sandbox-cgroup=v2", "--net-raw", "--overlay2=none"]}}
}' > /etc/docker/daemon.json
systemctl restart docker

echo "host-setup: sandboxes never reach the metadata service"
cat > /etc/systemd/system/metro-metadata-guard.service <<'EOF'
[Unit]
Description=Drop container traffic to the cloud metadata service
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'iptables -C DOCKER-USER -d 169.254.169.254/32 -j DROP 2>/dev/null || iptables -I DOCKER-USER -d 169.254.169.254/32 -j DROP'

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now metro-metadata-guard.service

echo "host-setup: networks"
docker network inspect agents >/dev/null 2>&1 || docker network create --opt com.docker.network.bridge.enable_icc=false agents

echo "host-setup: the deploy user and folders"
id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --groups docker deploy
install -d -o deploy -g deploy -m 755 /srv/metro
install -d -o root -g root -m 700 /srv/agents
install -d -o root -g deploy -m 750 /etc/metro /etc/metro/origin
install -d -o root -g root -m 755 /etc/metro/agents

echo "host-setup: the updater, off until the services are set up (README, step 7)"
here=$(cd "$(dirname "$0")" && pwd)
install -m 755 "$here/metro-update.sh" /usr/local/sbin/metro-update
install -m 644 "$here/metro-update.service" "$here/metro-update.timer" /etc/systemd/system/

echo "host-setup: the runner keeper, off until an agent has a runner (README, Runners)"
install -m 755 "$here/metro-runners.sh" /usr/local/sbin/metro-runners
install -m 644 "$here/metro-runners.service" "$here/metro-runners.timer" /etc/systemd/system/

echo "host-setup: the nightly backup, off until metro-backup-setup (README)"
install -m 755 "$here/metro-backup.sh" /usr/local/sbin/metro-backup
install -m 755 "$here/metro-backup-setup.sh" /usr/local/sbin/metro-backup-setup
install -m 644 "$here/metro-backup.service" "$here/metro-backup.timer" /etc/systemd/system/
systemctl daemon-reload

echo "host-setup: done. SSH takes keys only, as Ubuntu's cloud image sets it"
