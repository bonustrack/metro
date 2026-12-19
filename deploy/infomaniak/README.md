# api, mcp and gateway on the Infomaniak server

How Metro's three services run on the Infomaniak server (plan: `docs/INFOMANIAK.md`). They serve
api.metro.box, mcp.metro.box and gateway.metro.box since the switch (step 6 of the plan); Fly's
apps are kept scaled to zero for a week as the way back.

- `compose.yml`: two copies of mcp and gateway, as on Fly, and two slots for api, of which only
  one runs, as api keeps enrollment tickets and the agent requests it has seen in its own memory
  (one machine on Fly too). Each is on a port of the host's loopback, with Caddy in front on the
  host's network. The images are built from the same root `Dockerfile` Fly uses
  (one stage per service, picked with the `SERVICE` build argument), tagged with the commit and
  labelled with it.
- `Caddyfile`: api.metro.box, mcp.metro.box and gateway.metro.box, all DNS only, with
  certificates Caddy gets from Let's Encrypt. Each address goes to its two ports and skips one
  whose `/health` fails. Each agent's site file (`/etc/metro/agents/<name>.caddy`,
  written by `agent.sh`) is imported, so `https://<node>.agents.metro.box` reaches that agent with
  a Let's Encrypt certificate.
- `deploy.sh <tag>`: pulls the images, runs the migrations once (a failure stops here and
  nothing restarts), then starts api in its free slot, waits until it is healthy and 10 seconds
  more for Caddy to see it, and removes the old one; then replaces each copy of mcp and gateway in
  turn the same way, so something always serves. Last, it removes the older images of api, mcp and
  gateway, keeping the one it deployed, the 2 newest others and `latest` (a refusal is logged and
  the deploy still counts as done). Docker 29 keeps images in containerd's store,
  `/var/lib/containerd` on the 48 GB system disk, not in `/srv/docker`: until 2026-12-19 nothing
  removed them, 244 old images filled that disk to 95%, and the first cleanup by hand freed 24 GB.
- `.github/workflows/infomaniak.yml`: runs on every push to `main`. Builds the images and pushes
  them to GHCR, which serves them to anyone, so nothing logs in. It never reaches the server.
- `metro-update.sh` (`/usr/local/sbin/metro-update`, run every minute as `deploy` by
  `metro-update.timer`): when `metro-api:latest` names a new commit and all three images of that
  commit are pushed, takes `compose.yml`, `Caddyfile` and `deploy.sh` out of that api image and
  runs `deploy.sh <commit>`. The `Caddyfile` is written in place: Caddy's container mounts that
  one file, and a new file put in its place stays unseen until the container is made again. It
  records the commit first, so a failed deploy is not retried; a rollback is
  `deploy.sh <older commit>` as `deploy`.

## Setting up the server once

1. **The server** (Less runs these, or approves them; they cost money from the moment they
   exist): an `a16_ram64` instance of Ubuntu 24.04 in `dc3-a`, a 600 GB volume attached to it,
   one public IPv4, and a security group that lets in only TCP 80 and 443, UDP 443, and TCP 22
   (SSH takes keys only).
2. **`host-setup.sh <volume device>`** as root: formats and mounts the volume at `/srv` (Docker's
   data lives there too), installs Docker and gVisor (`runsc` from gVisor's apt repository, which
   Ubuntu's automatic updates also follow: a new release applies to each agent at its next start),
   registers the `runsc-agent` runtime with the flags the sandbox needs, sets Docker's MTU to the
   host's, drops every container's traffic to `169.254.169.254`, makes the `agents` network
   (containers on it cannot reach each other), the `deploy` user and the folders, and installs
   the updater, off.
3. **DNS** in Cloudflare, DNS only: `*.agents.metro.box` to the server's IPv4.
4. **Secrets** in `/etc/metro/api.env`, `mcp.env`, `gateway.env` (owner root, group deploy, mode
   640): the names listed by `fly secrets list` for the apps `metro`, `metro-mcp` and
   `metro-gateway`, with `DATABASE_URL` on port 6432, PlanetScale's PgBouncer
   (`docs/rules/DATABASE.md`). Less sets the values; they never go through a chat or the
   repository.
5. **`/etc/metro/caddy.env`**: `API_HOST`, `MCP_HOST` and `GATEWAY_HOST` only while testing
   under other names; otherwise empty, but it must exist. `/etc/metro/origin` is mounted and may
   stay empty: the Cloudflare origin certificate and `CLOUDFLARE_RANGES` the api used until
   2026-12-17 are kept on the Geneva server only as the way back (`docs/INFOMANIAK.md`, step 6).
6. **The updater**: `systemctl enable --now metro-update.timer`, once the steps above are done.

## Agents

`deploy/agent/Dockerfile` is one agent's whole server: Ubuntu 24.04 with systemd as its first
process and what an EC2 server got from the launcher's user data (removed on 2026-12-18), plus pip and the Python
libraries Ubuntu's server image had on every EC2 server (not its own tools: apt, apport, netplan,
launchpad, dbus, systemd), and the tools installed by hand on one (`poppler-utils`, `opus-tools`,
`pocketsphinx`, `libatomic1`). `deploy/agent/agent.sh`
(installed as `/usr/local/sbin/metro-agent`, copied by hand when it changes) runs one as root on the server: `agent.sh start <name> <node name> <memory>` makes
`/srv/agents/<name>/{metro,agent,cron,units}` (adding what the image has there and they lack,
never replacing a file), mounted at `/var/lib/metro`, `/home/agent`,
`/var/spool/cron` and `/etc/systemd/system`, and starts the container `agent-<name>` in gVisor
with that memory cap; it refuses while that container runs, so a live agent is never recreated by
mistake (`docker stop -t 60 agent-<name>` first, which also takes a newer image). It keeps the
agent's port in `/srv/agents/<name>/port` (from 20001 up, published on the host's loopback only),
hands the sandbox its address `https://<node>.agents.metro.box` (`/etc/metro-public-url`), writes
its Caddy site file and reloads Caddy. At boot, `metro-firstboot` runs
`metro service install --public-url <that address>` when the service or the root side is missing
(a first start, or a container made again from a newer image). On a container made again, the
service file is already there, so the daemon starts before the sudo rules exist and cannot start
the agent's session; `metro-firstboot` then restarts it.

Every agent moved from EC2 by 2026-12-18 (`docs/INFOMANIAK.md`, step 7) with `move-out.sh`, which
then left the repository. `agent.sh own <name>` stays for files copied in from another server: it
gives them to the sandbox's users and removes the stores' `runtime.json` and `runner.json`, so they
copy Metro's own modules again; then `agent.sh start <name> <node name> <memory>`. Never run the
same agent in two places at once: XMTP and WhatsApp allow one writer.

## Backups

Every night at about 02:30 Geneva time, `metro-backup.timer` runs `metro-backup`
(`/usr/local/sbin`, as root): restic copies `/etc/metro` (the services' secrets and the origin
certificate), `/srv/metro` and `/srv/agents` (every agent's whole server) to Swiss Backup, then
keeps 7 daily and 4 weekly snapshots, prunes the rest and reads back 1% of the stored data to check
it. Restic encrypts everything on the server before it leaves, so Swiss Backup holds nothing it can
read. Swiss Backup is Infomaniak's backup product, outside the Public Cloud project, so the key on
the server reaches only the backups (Less, 2026-12-17). The copy is taken while the agents run: a
file written during the copy is saved as it was at that moment, and one that vanishes is skipped
with a warning.

Setting it up once (done on 2026-12-17): Less orders Swiss Backup with 1 TB and one Backup Cloud
device, adds an S3 device named `metro` (Cloud storage, Add a device), opens it (the row's menu,
Manage the device), clicks Generate new keys, and runs `sudo metro-backup-setup` on the server. It
asks for the endpoint (`https://s3.swiss-backup02.infomaniak.com`), the two keys and a backup
password of 20 characters or more (only the endpoint shows); checks them against Swiss Backup,
makes the repository (`default/metro-geneva`) and keeps them in `/etc/metro-backup` (root only);
then turns the timer on and starts the first backup. Restic keeps its cache in
`/var/cache/metro-backup`. **The backup password lives only on the server and in Less's password
manager: without it, the backups cannot be read.** The keys can be made again on the device's page
at any time; run the setup again with the same password.

Checking: `systemctl status metro-backup` and `journalctl -u metro-backup` for the last run,
`sudo metro-backup restic snapshots` for what is kept. `sudo metro-backup restic <arguments>` runs
any restic command against the backups.

Restoring one agent: `docker stop -t 60 agent-<name>`, move `/srv/agents/<name>` aside (restic
never deletes a file the snapshot does not have), then
`sudo metro-backup restic restore latest --include /srv/agents/<name> --target /`, then
`agent.sh start <name> <node name> <memory>`. On a new server: `host-setup.sh`, then
`metro-backup-setup` with the same password, then restore `/etc/metro`, `/srv/metro` and
`/srv/agents` the same way, start each agent and run `deploy.sh "$(cat /srv/metro/.commit)"` as
`deploy`.

## At the switch

Done on 2026-12-17 (`docs/INFOMANIAK.md`, step 6): the workflow builds on every push to `main`,
Fly's GitHub deploys of `metro` are off, and the Fly workflows (`mcp.yml`, `gateway.yml`) run only
by hand. They and the `fly.toml` files go after the week Fly stays scaled to zero.
