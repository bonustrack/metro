# api, mcp and gateway on the Infomaniak server

How Metro's three services run on the Infomaniak server (plan: `docs/INFOMANIAK.md`). They serve
api.metro.box, mcp.metro.box and gateway.metro.box since the switch (step 6 of the plan).

- `compose.yml`: two copies of mcp and gateway, and two slots for api, of which only
  one runs, as api keeps enrollment tickets and the agent requests it has seen in its own memory.
  Each is on a port of the host's loopback, with Caddy in front on the
  host's network. The images are built from the root `Dockerfile`
  (one stage per service, picked with the `SERVICE` build argument), tagged with the commit and
  labelled with it.
- **The page** (`deploy/web/`): `metro-web` is the Expo web export of `apps/app` in a small Caddy
  that serves it on :8450, with brotli and gzip files made at build time and a year of cache for the
  hashed files. It has two slots like api (`web-a`, `web-b`), so a page and its files always come from
  one version. Its Caddy is 2.11: 2.10.2 answers a compressed file with 206 instead of 200. The site
  `metro.box` in the `Caddyfile` gets its certificate at the first visit (`on_demand`, allowed for that
  one name by the site on `127.0.0.1:18459`), because the server cannot get one before the DNS record
  points to it. That record is `A 195.15.202.75`, DNS only,
  since 2026-12-29. Visitors get
  the compressed files only through `precompressed`: a `hide` for them also turns that off.
- `Caddyfile`: api.metro.box, mcp.metro.box and gateway.metro.box, all DNS only, with
  certificates Caddy gets from Let's Encrypt. Each address goes to its two ports and skips one
  whose `/health` fails. api.metro.box's answers are compressed (`encode zstd gzip`): Cloudflare
  did it until 2026-12-17, and a long chat's read is 739 KB of JSON, 209 KB gzipped, which took
  8 to 15 s to reach Less's network uncompressed. mcp and gateway stay as they are: their callers
  are on the same server. Each agent's site file (`/etc/metro/agents/<name>.caddy`,
  written by `agent.sh`) is imported, so `https://<node>.agents.metro.box` reaches that agent with
  a Let's Encrypt certificate.
- `deploy.sh <tag>`: pulls the images, runs the migrations once (a failure stops here and
  nothing restarts), then starts api in its free slot, waits until it is healthy and 10 seconds
  more for Caddy to see it, and removes the old one; then replaces each copy of mcp and gateway in
  turn the same way, so something always serves, and last the page, swapped like api. Then it removes
  the older images of api, mcp, gateway and web, keeping the one it deployed, the 2 newest others and `latest` (a refusal is logged and
  the deploy still counts as done). Docker 29 keeps images in containerd's store,
  `/var/lib/containerd` on the 48 GB system disk, not in `/srv/docker`: until 2026-12-19 nothing
  removed them, 244 old images filled that disk to 95%, and the first cleanup by hand freed 24 GB.
  Since 2026-12-29 it also removes the images nothing uses: untagged ones (a new `metro-agent:latest`
  leaves the one before it untagged) and tagged `metro-agent` images older than 7 days. An image any
  container uses, even a stopped one, stays, and so do volumes and agents' files. The deploy's log
  gives the disk's free space before and after.
- `.github/workflows/infomaniak.yml`: runs on every push to `main`. Builds the images and pushes
  them to GHCR, which serves them to anyone, so nothing logs in. It never reaches the server.
- `metro-update.sh` (`/usr/local/sbin/metro-update`, run every minute as `deploy` by
  `metro-update.timer`): when `metro-api:latest` names a new commit and all four images of that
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
   640): `DATABASE_URL` (port 6432, PlanetScale's PgBouncer, `docs/rules/DATABASE.md`) and
   `METRO_CONNECTORS_KEY` in all three, and in `api.env` the sign-in secrets
   (`docs/OWN-ACCOUNTS.md`). Less sets the values; they never go through a chat or the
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
mistake (`docker stop -t 60 agent-<name>` first). It pulls the image first, so a start takes the
newest one the `infomaniak.yml` workflow built (a local tag like `metro-agent:before-ripgrep`, given
as `AGENT_IMAGE`, cannot be pulled and starts as it is, with a warning). It keeps the
agent's port in `/srv/agents/<name>/port` (from 20001 up, published on the host's loopback only),
hands the sandbox its address `https://<node>.agents.metro.box` (`/etc/metro-public-url`), writes
its Caddy site file and reloads Caddy. It also gives the agent its private link to a runner
sandbox and that runner's address (`/etc/metro-runner-url`, see Runners). At boot, `metro-firstboot` runs
`metro service install --public-url <that address>` when the service or the root side is missing
(a first start, or a container made again from a newer image). On a container made again, the
service file is already there, so the daemon starts before the sudo rules exist and cannot start
the agent's session; `metro-firstboot` then restarts it.

Every agent moved from EC2 by 2026-12-18 (`docs/INFOMANIAK.md`, step 7) with `move-out.sh`, which
then left the repository. `agent.sh own <name>` stays for files copied in from another server: it
gives them to the sandbox's users and removes the stores' `runtime.json` and `runner.json`, so they
copy Metro's own modules again; then `agent.sh start <name> <node name> <memory>`. Never run the
same agent in two places at once: XMTP and WhatsApp allow one writer.

## Runners

Each agent can have a runner sandbox beside it, `runner-<name>`, where Claude Code, Codex and
`agy` run instead of in the agent's sandbox (`docs/RUNNER-SANDBOXES.md`, Step 2 design). Only an
agent that opts in gets one; the first is the test agent.

- **The image**, `deploy/runner/Dockerfile`: Debian with Node 22, Bun 1.4.0, ripgrep, the CLI at
  one published version with its Agent SDK runner already prepared in `/opt/metro/sdk-runner`
  (`METRO_RUNNER_STORE`, so `metro runner` downloads nothing), Codex and `agy` at the versions
  pinned in the Dockerfile (`agy` from Google's own release file, checked against the SHA-512 its
  installer's manifest gives), the user `runner` (uid 10001, home `/home/runner`), and
  `metro runner` as its command. The `runner-image` job of `publish-cli.yml` builds it right after
  each real npm publish (never on a dry run) and pushes `ghcr.io/bonustrack/metro-runner:<version>`.
  **The first push makes a private package**: make it public once in the package's settings on
  GitHub, like the other images, since the server pulls without logging in.
- **The link**: each agent has its own network `link-<name>`, made `--internal` and with no address
  on its bridge (`com.docker.network.bridge.inhibit_ipv4`), so the runner reaches its agent and
  nothing else, not even the server. Its /29 comes from the agent's port (port 20001 is
  `10.250.0.0/29`, 20002 the next one, and so on) and is kept in `/srv/agents/<name>/link`; the
  agent is `.2`, the runner `.3`, each with a fixed MAC address made from its address
  (`02:6d:0a:fa:` and the address's last two numbers), so the link stays up across restarts.
  `agent.sh start` makes the network and gives the agent both networks (`agents` first), and hands
  it the runner's address (`/srv/agents/<name>/runner-url`, at `/etc/metro-runner-url`:
  `http://<runner address>:8421`). A sandbox does not see a network added while it runs, so an
  agent started by an older `agent.sh` gets its link only by starting again
  (`docker stop -t 60 agent-<name>`, then `agent.sh start <name> <node name> <memory>`).
- **`agent.sh runner <name> [version]`** starts the runner, or replaces it (a stop of 30 seconds,
  then a new container). It refuses while `agent-<name>` is not running, while the daemon's key
  (`/srv/agents/<name>/metro/.metro/agents/runner-key`) is missing, and for an agent started
  without its link. It copies the key to `/srv/agents/<name>/runner-config/key` (mode 0400, owned by
  the runner's uid) and starts `runner-<name>` in gVisor on the link only, with no published port,
  1 GB of memory, every capability dropped, `/srv/agents/<name>/runner` as `/home/runner`, the key
  at `/etc/metro-runner/key`, `METRO_RUNNER_DAEMON=http://<agent address>:8420` and
  `METRO_AGENT_HOME=/home/agent`. With no version, it runs the agent's own.
- **`agent.sh version <name>`** prints the CLI version the agent has installed, read from
  `/srv/agents/<name>/metro/.npm-global/lib/node_modules/@stage-labs/metro/package.json`. The
  agent's daemon writes that folder, so the file is read only when the file actually opened is
  that path (no link on the way, a regular file), and only a version like `0.1.0-beta.398` is
  accepted. The runner key is read the same way.
- **`metro-runners.timer`** runs `metro-runners` (`/usr/local/sbin`, as root) every minute: for
  each `/srv/agents/<name>` holding a file `runner-on` and whose `agent-<name>` runs, it reads the
  version the agent's daemon runs (`/health` on its port of this server), and when `runner-<name>`
  is missing or runs another version (its image's `org.opencontainers.image.version`), pulls that
  image and runs `metro-agent runner <name> <version>`. **It waits while the agent works in a chat**
  (`working` in the same answer, which only a caller on this server gets), 6 hours at most, and
  keeps the runner as it is while the daemon does not answer: a new runner ends every chat that
  runs in the old one. The image of a version that is installed but does not run yet is pulled
  ahead. One agent's failure never stops the others. It logs one line per change, and a
  refusal that repeats every minute only once (`journalctl -u metro-runners`). After a change it
  removes the runner images no container uses and no agent wants. So a restart
  of the agent on a new version moves its runner within a minute or two, once the image of that
  version is pushed and the chats are quiet; it ends the runner's warm sessions, as a daemon update
  ends chat processes. To update an agent: `metro update --restart` as the user `metro` in its
  sandbox, at any time.
- **Turning it on for an agent**: the agent runs a CLI that writes the runner key and has a runner
  image, and was started with its link. Then `touch /srv/agents/<name>/runner-on`; the timer starts
  the runner within a minute. The timer's files are installed by `host-setup.sh` on a new server,
  and by hand on this one, like `agent.sh`: `install -m 755 metro-runners.sh
  /usr/local/sbin/metro-runners`, `install -m 644 metro-runners.service metro-runners.timer
  /etc/systemd/system/`, `systemctl daemon-reload`, `systemctl enable --now metro-runners.timer`.
- **Rolling back**: `rm /srv/agents/<name>/runner-on`, then `docker rm -f runner-<name>`. The
  agent keeps its link and its `runner-url` file, which do nothing without a runner. The runner's
  folders stay in `/srv/agents/<name>` (and in the backups) until removed by hand.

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

Done on 2026-12-17 (`docs/INFOMANIAK.md`, step 6): the workflow builds on every push to `main`.
The services ran on Fly before; its files and workflows were removed on 2026-12-29.
