# One agent's whole server, run in gVisor with systemd as its first process
# (docs/INFOMANIAK.md, The agent sandbox). It carries what apps/api/src/aws/user-data.ts
# installs on an EC2 server; the agent's state lives in folders the host mounts.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive container=docker

RUN apt-get update \
    && apt-get install -y --no-install-recommends systemd systemd-sysv dbus cron curl ca-certificates \
       git tmux unzip sudo iptables python3 ffmpeg gnupg iproute2 \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash \
    && curl -fsSL https://tailscale.com/install.sh | sh \
    && update-alternatives --set iptables /usr/sbin/iptables-legacy \
    && update-alternatives --set ip6tables /usr/sbin/ip6tables-legacy \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --system --create-home --home-dir /var/lib/metro --shell /usr/sbin/nologin --groups systemd-journal metro \
    && chmod 711 /var/lib/metro \
    && useradd --create-home --shell /bin/bash agent \
    && grep -q '^FLAGS=' /etc/default/tailscaled \
    && sed -i 's/^FLAGS=.*/FLAGS="--tun=userspace-networking"/' /etc/default/tailscaled

COPY metro-firstboot.sh /usr/local/sbin/metro-firstboot
COPY metro-firstboot.service /etc/systemd/system/metro-firstboot.service

RUN chmod 755 /usr/local/sbin/metro-firstboot \
    && systemctl mask systemd-sysctl.service getty.target console-getty.service systemd-udevd.service \
    && systemctl enable tailscaled.service cron.service metro-firstboot.service

STOPSIGNAL SIGRTMIN+3
CMD ["/bin/sh", "-c", "mount -o remount,rw /sys/fs/cgroup || echo 'agent: /sys/fs/cgroup stays read-only, so systemd will stop' >&2; exec /sbin/init"]
