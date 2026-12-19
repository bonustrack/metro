# One agent's whole server, run in gVisor with systemd as its first process
# (docs/INFOMANIAK.md, The agent sandbox). It carries what the EC2 launcher's user data
# installed on a server (the launcher was removed on 2026-12-18), the Python libraries
# Ubuntu's server image had there (with pip), and the tools installed by hand on one
# (PDF, Opus and speech tools); the agent's state lives in folders the host mounts.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive container=docker

RUN apt-get update \
    && apt-get install -y --no-install-recommends systemd systemd-sysv dbus cron curl ca-certificates \
       git tmux unzip sudo iptables python3 ffmpeg gnupg iproute2 ripgrep \
       poppler-utils opus-tools pocketsphinx pocketsphinx-en-us python3-pocketsphinx libatomic1 \
       python3-attr python3-automat python3-babel python3-bcrypt python3-blinker python3-boto3 \
       python3-botocore python3-certifi python3-cffi-backend python3-chardet python3-click \
       python3-colorama python3-configobj python3-constantly python3-cryptography python3-dateutil \
       python3-distro python3-gdbm python3-hamcrest python3-httplib2 python3-hyperlink python3-idna \
       python3-incremental python3-jinja2 python3-jmespath python3-json-pointer python3-jsonpatch \
       python3-jsonschema python3-jwt python3-magic python3-markdown-it python3-markupsafe \
       python3-mdurl python3-netaddr python3-netifaces python3-oauthlib python3-openssl \
       python3-packaging python3-pexpect python3-pip python3-pkg-resources python3-ptyprocess \
       python3-pyasn1 python3-pyasn1-modules python3-pygments python3-pyparsing python3-pyrsistent \
       python3-requests python3-rich python3-s3transfer python3-serial python3-service-identity \
       python3-setuptools python3-six python3-twisted python3-typing-extensions python3-tz \
       python3-urllib3 python3-yaml python3-zope.interface \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash \
    && update-alternatives --set iptables /usr/sbin/iptables-legacy \
    && update-alternatives --set ip6tables /usr/sbin/ip6tables-legacy \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --system --create-home --home-dir /var/lib/metro --shell /usr/sbin/nologin --groups systemd-journal metro \
    && chmod 711 /var/lib/metro \
    && useradd --create-home --shell /bin/bash agent

COPY metro-firstboot.sh /usr/local/sbin/metro-firstboot
COPY metro-firstboot.service /etc/systemd/system/metro-firstboot.service

RUN chmod 755 /usr/local/sbin/metro-firstboot \
    && systemctl mask systemd-sysctl.service getty.target console-getty.service systemd-udevd.service \
    && systemctl enable cron.service metro-firstboot.service

STOPSIGNAL SIGRTMIN+3
CMD ["/bin/sh", "-c", "mount -o remount,rw /sys/fs/cgroup || echo 'agent: /sys/fs/cgroup stays read-only, so systemd will stop' >&2; exec /sbin/init"]
