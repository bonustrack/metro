#!/bin/sh
mount -o remount,rw /sys/fs/cgroup || echo "metro-init: /sys/fs/cgroup stays read-only, systemd will stop" >&2
exec /sbin/init
