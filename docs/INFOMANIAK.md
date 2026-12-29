# Moving Metro to Infomaniak (plan, 2026-12-14)

Metro's services leave Fly.io and its agents leave AWS. Everything runs on one Infomaniak server in
Switzerland, and the database stays on PlanetScale, moved to Frankfurt. This plan replaces the
hosting parts of `docs/HOSTED-SESSIONS.md` (one server and one database per organization) and of
`docs/HOSTED-AGENTS.md`.

Status (2026-12-18): the database moved on 2026-12-15, the services on 2026-12-17 (step 6), and
every agent runs on the Geneva server since 2026-12-18 (step 7, Lisa and Emma included). The code
part of step 8 (no AWS server plumbing, no Tailscale) is done the same day; what is left is by hand
(see step 8).

## Decisions (Less, 2026-12-14)

- **Leave Fly**: api.metro.box, mcp.metro.box and gateway.metro.box move to Infomaniak.
- **One Infomaniak server for everything**: the three services and every agent, in Geneva. Chosen
  over one server per organization, knowing a single server is a single point of failure.
- **Each agent's whole server moves into its own gVisor sandbox**: daemon, Claude Code, channels,
  files, as they are today. The per-chat sandboxes of `HOSTED-SESSIONS.md` are not the first step.
- **gVisor, not microVMs**: Firecracker needs `/dev/kvm`, which Infomaniak VMs do not give (see
  Facts). Anthropic runs claude.ai code "in a gVisor container on isolated infrastructure".
- **The database stays on PlanetScale and moves to Frankfurt** (Less: "Frankfurt for db is
  acceptable"), ahead of the rest (`docs/DATABASE-FRANKFURT.md`). Only the server has to be in
  Switzerland. Done on 2026-12-15.
- **Every agent moves, Stage Labs first**, one agent at a time: Tony, Alice, Chen, Emma, then
  Anderra's Andy and Suzy, then MCI's Lisa and Rosa.
- **No Tailscale on the Geneva server** (Less, 2026-12-16: "would be great if we could simplify"):
  agents get their address from the server's own Caddy, the server updates itself, SSH uses keys.
  The agents still on EC2 keep Tailscale until they move; after the last one, Metro has no
  Tailscale at all. See Without Tailscale. Done on 2026-12-18: Metro's code has no Tailscale.

## Why now

On 2026-12-14 api.metro.box moved from Fly `iad` to `fra` while the database stayed in AWS
us-east-1, so every query crosses the Atlantic (about 90 ms). Emma's session upload went from one
4 MB save every 3 s to one every 10 s (7 to 9 s per save, measured on her server). From Geneva,
Frankfurt is about 21 ms away. Since 2026-12-15 the database is in Frankfurt and api, mcp and
gateway run in Fly `fra`, the same region, until the Geneva server takes over.

## Facts this plan rests on (read 2026-12-14)

- **Infomaniak Public Cloud** (OpenStack): two data centres in Geneva (dc3-a, dc4-a), hourly
  billing. Largest general flavor `a16_ram64` (16 vCPU, 64 GB). No official word on nested
  virtualization in Public Cloud; the VPS FAQ says no, and a user found no `/dev/kvm` there. Plan
  for none.
- **Prices change on 2027-01-01, for existing servers too**: flavors of 8 GB or less cost 1.3
  times more, above 8 GB 3 times more. In EUR a month (730 hours), now then 2027: `a8_ram32` 29.46
  then 88.39, `a16_ram64` 58.93 then 176.78. Block storage perf1 about 0.08 a GB a month, reserved
  IPv4 about 3.00, S3 about 0.0095 a GB.
- **Quotas per project**: level 1 allows 64 GB of RAM, 1,000 GB of disk and 10 instances in all;
  levels 2 and 3 go to 1 TB and 2 TB of RAM.
- **gVisor** runs without KVM on its default platform (systrap), inside a VM, as Docker's `runsc`
  runtime (Linux 5.9 or newer). Node and Python are in its release tests; Bun, tmux, git and
  ffmpeg are not named. Limits that matter here: no cgroups inside the sandbox (the host's limit on
  the whole sandbox still holds), inotify sees only changes made inside, io_uring off. About 15 to
  50 MB of memory per sandbox.
- **PlanetScale Postgres** has no Swiss region; the closest is AWS Frankfurt (`eu-central-1`). A
  branch's region is fixed when it is made, so moving means a new branch in Frankfurt, a copy, and
  a switch. A plain dump stops writes for up to an hour; pgcopydb or WAL replication for minutes.
- **Cloudflare** answers 524 after 125 s with no answer from the origin, on any plan and through a
  Tunnel too. That is why gateway.metro.box is DNS only (a quiet model stream would be cut).
  api.metro.box went through Cloudflare's proxy until 2026-12-17 (see step 6).

## The shape

```
Cloudflare DNS: api, mcp, gateway and *.agents.metro.box, all DNS only
            |
   Infomaniak, Geneva: one VM, Ubuntu 24.04, Docker
   - Caddy on 443 (the host's network), routing by host name
   - api x2, mcp x2, gateway x2: plain containers, our own code, ports on the host's loopback
   - one gVisor (runsc) container per agent, its daemon's port on the host's loopback
       inside: cron, `metro serve` as metro, Claude Code as agent, the root helper
   - for an agent that opts in, a gVisor runner container beside it, on a private link only
   - a data volume: /srv/agents/<agent>/{metro,agent,cron,units,runner}
   - a timer that pulls new images and deploys them, one that keeps each runner on its agent's version
            |
PlanetScale Postgres, Frankfurt (eu-central-1)
```

- **Size**: today's agents use about 1 GB of RAM each (2 vCPU each; Emma has 15 GB and 4 vCPU, and
  uses about 2), plus 6 to 50 GB of disk each and 268 GB for Emma. With 3 GB per sandbox (6 for
  Emma) and 6 GB for the services, 64 GB leaves room for peaks. `a16_ram64_disk50_perf1` (its own
  50 GB system disk) with a 600 GB perf1 volume and one IPv4: EUR 114 a month before VAT now
  (62.84, 48.18, 3.00), 232 from 2027 (the server alone goes to 180.69). Today Fly and the
  EC2 servers cost roughly USD 400 a month (an estimate from list prices). Resizing restarts every
  agent, so start with room.
- **Ingress for the services**: Caddy on 443 routes by host name. api, mcp and gateway are DNS
  only, so Caddy holds a Let's Encrypt certificate for each and answers anyone (api went through
  Cloudflare's proxy, with a Cloudflare origin certificate, until 2026-12-17; see step 6). SSH with keys only.
  **Caddy speaks HTTP/1.1 and HTTP/2 only, never HTTP/3** (`servers { protocols h1 h2 }` in the
  `Caddyfile`, 2026-12-20): over HTTP/3 a 6 MB image from an agent reached Bangkok at 75 to 100 KB/s,
  while TCP on the same path moves 2.2 MB/s. Raising the UDP buffers (`net.core.rmem_max`, 7.5 MB)
  did not help.
  Two containers per service behind Caddy, so a deploy restarts one at a time (today one api
  machine leaves an 8 s gap at every deploy).
- **Agents get a new address when they move**: `https://<node>.agents.metro.box` (for example
  `metro-vutmn2.agents.metro.box`) instead of `<node>.tail17c4f8.ts.net`. The node name, the agent
  key, the enrollment and every chat link stay the same (links use slugs, not addresses).
- **Backups**: every night, restic copies the agents' folders, the services' files and their
  secrets, encrypted on the server, to Swiss Backup, Infomaniak's backup product, outside the
  Public Cloud project, so the key on the server reaches only the backups (Less, 2026-12-17;
  `deploy/infomaniak/README.md`, Backups). Sessions and memory already live in Metro's database.

## What replaces Fly

| Fly today | On Infomaniak |
| --- | --- |
| Merge to main deploys api (and mcp, gateway) | One GitHub workflow builds the images and pushes them to GHCR; the server sees the new `latest` within a minute and runs `deploy.sh` itself (see Without Tailscale) |
| `release_command` runs migrations | `deploy.sh` runs `db:migrate` in a one-off container first; a failure stops the deploy and the old containers keep serving |
| Health checks and restarts | Docker health checks, `restart: always`, Caddy drops a failing container |
| Fly secrets | One root-only env file per service on the server |
| Fly OIDC token for AWS (`fly-oidc.ts`, `metro-identity.yaml`) | Needed only while agents remain on AWS (launch, resize, delete, CloudWatch charts, connected accounts): the key of the user `metro-api-key`, which may only take the `metro-api` role, set as `METRO_AWS_ROLE_KEY_ID` and `METRO_AWS_ROLE_KEY_SECRET`; deleted with the last EC2 server. The code went on 2026-12-18; the key, the user and the role are deleted by hand (step 8) |
| `FLY_MACHINE_ID` in the gateway | The container's host name |
| `fly logs` | `docker logs` and journald on the server |

## The agent sandbox

Tested on 2026-12-14 with gVisor `release-20261207.4` on its systrap platform, nested in Docker
Desktop on a Mac (no KVM). Node 22, Bun 1.4, tmux, git, Python, ffmpeg, cron and inotify work as
they are. The rest needed these choices:

- **systemd runs as the sandbox's first process**, so `metro service install`, the root helper, its
  units and the agent's timers work unchanged. It needs runsc's `--in-sandbox-cgroup=v2` (with the
  default every unit fails with `status=219/CGROUP`) and `systemd-sysctl` masked.
- **sudo needs `--allow-suid`**; without it sudo refuses (`effective uid is not 0`).
- **Tailscale ran with `--tun=userspace-networking`** in the 2026-12-16 test (gVisor refuses the TUN
  flag Tailscale asks for, `IFF_VNET_HDR`), and Funnel worked in that mode. Without Tailscale the
  sandbox needs neither.
- **iptables-legacy with `--net-raw` and `CAP_NET_ADMIN`** for the guard that keeps the agent away
  from the metadata service (iptables-nft fails inside gVisor; without the capability every table
  is missing and `metro service install` stops at `metro-imds.service`, checked on the server on
  2026-12-16). Like `CAP_SYS_ADMIN`, it acts on the sandbox's own network stack only. The host
  also drops the sandboxes' traffic to `169.254.169.254`, since OpenStack serves its metadata there
  too.
- **Memory is capped from outside**, on the whole sandbox (memory and swap set to the same value):
  a limit set inside, like the Claude session's `MemoryMax`, is recorded but not enforced. So when
  an agent runs out of memory, its whole sandbox restarts, not only Claude's session. Emma's did 4
  times in 28 hours in December 2026. So the daemon guards it itself (`claude/memory-guard.ts`,
  2026-12-27): when less than 15% (768 MB to 2 GB) is left it ends the agent's largest process
  group, never Metro, a Claude Code session or a Postgres server.
- **About 75 MB** of memory for an idle sandbox running systemd.
- **The sandbox gets the server's own DNS servers** (`agent.sh` copies
  `/run/systemd/resolve/resolv.conf` and mounts it at `/etc/resolv.conf`): on a Docker network of
  our own, like `agents`, Docker answers names at `127.0.0.11` through a redirect gVisor's network
  stack never sees, so every name failed (checked on the server on 2026-12-16; plain addresses and
  the default bridge worked).
- **systemd needs a writable `/sys/fs/cgroup`**, which Docker mounts read-only for a container that
  is not privileged: systemd stopped at once with status 255 (`mkdir /sys/fs/cgroup/init.scope`:
  read-only file system; checked on the server on 2026-12-16, the Mac test had it writable). So the
  sandbox gets `CAP_SYS_ADMIN`, and the image remounts it writable before it runs systemd. In
  gVisor that capability acts on the sandbox's own kernel only, never the host's;
  `--privileged` also worked but would hand the sandbox the host's devices.

One image, built from what the launcher's user data (`apps/api/src/aws/user-data.ts`, removed on
2026-12-18) installed on an EC2 server (Node 22,
Bun, tmux, cron, sudo, git, Python, ffmpeg, the users `metro` and `agent`), plus systemd, and no
Tailscale. It also has pip and the 59 Python libraries (`requests`, `yaml`, `boto3`, `cryptography`,
`jinja2`, `twisted`, …) that Ubuntu's server image had on every EC2 server and the minimal image
lacks: Lisa's scripts stopped on a missing `typing_extensions`, then `requests`, after her move
(2026-12-17). It also has what was installed by hand on an old server: `poppler-utils` (Pat,
Andy, Lisa), `opus-tools` and `libatomic1` (Lisa), `pocketsphinx` with its Python module (Alice). Each agent is one container of it with runsc's flags above, and its state in folders
on the data volume mounted at `/var/lib/metro`, `/home/agent`, `/var/spool/cron` and
`/etc/systemd/system`. A container made again from a newer image runs `metro service install` once
at boot, which writes the helper and the sudo rules again, then restarts the daemon: it started
from the kept service file before those rules existed, so it could not start the agent's session
(seen on all six rebuilds of 2026-12-18).

CloudWatch sends nothing off EC2, so the Server page has no charts for a moved agent until host
metrics replace them. (The charts, the machine's Insights tab and the daemon's CloudWatch sender were
removed on 2026-12-18; nothing replaces them yet.) The image and the script that runs one are in `deploy/agent/`, the server's
setup in `deploy/infomaniak/host-setup.sh`; the image is built and booted in step 3 (the Mac's
Docker disk was too small to build it on 2026-12-14).

## The runner sandbox (2026-12-19)

An agent can have a second gVisor container, `runner-<name>`, where Claude Code, Codex and `agy`
run with their own machine tools off and use the agent's sandbox as their computer
(`docs/RUNNER-SANDBOXES.md`). It is made from `ghcr.io/bonustrack/metro-runner:<CLI version>`,
built by the publish workflow right after each npm publish (`deploy/runner/Dockerfile`), and runs
as the user `runner` with `/srv/agents/<name>/runner` as its home. It is on one network only, the
agent's own `link-<name>`: internal, a /29 of `10.250.0.0/16` taken from the agent's port, no
address on the bridge, fixed addresses and MAC addresses for both sides. So the runner reaches its
agent's daemon on port 8420 and nothing else, and the agent, which keeps the `agents` network for
the internet, reaches the runner on port 8421 (`/etc/metro-runner-url`). The addresses go in as
files and variables, never names, since Docker's DNS fails under gVisor on our own networks. The
runner proves itself with a key the daemon writes (`runner-key` in its agents folder), which
`agent.sh runner` copies in read-only. A host timer, `metro-runners.timer`, moves each runner to
its agent's CLI version within a minute or two of an update; only agents with a `runner-on` file
in their folder get a runner. How to run, opt in and roll back: `deploy/infomaniak/README.md`,
Runners.

## Without Tailscale (plan, 2026-12-16; done on 2026-12-18)

Tailscale does four jobs for Metro today. On the Geneva server each one has a simpler answer:

| Tailscale today | On the Geneva server |
| --- | --- |
| Each agent's public address (Funnel) | The server's Caddy serves each agent at `https://<node>.agents.metro.box` |
| GitHub deploys over Tailscale SSH (`tag:ci`) | The server pulls new images itself; GitHub never reaches the server |
| Less's SSH (`tag:metro-host`, check mode) | Plain SSH with the `less-mac` key; Horizon's console if the key is lost |
| The AWS launcher adds servers to the tailnet | New agents are sandboxes on the server (already decided); the launcher goes with the last EC2 agent |

**Addresses and certificates.** One DNS only record in Cloudflare, `*.agents.metro.box` to the
server's IPv4 (no AAAA until the security group lets IPv6 in). Caddy gets a Let's Encrypt
certificate for each agent's name, as for gateway.metro.box, so TLS ends on our server, never at
Cloudflare: like Funnel today, where TLS ends on the box. The names sit under `agents.metro.box`
so one wildcard record covers every agent without catching any other `metro.box` name. They stay
DNS only: Cloudflare's free certificate covers only one level under `metro.box`, and its proxy
would end TLS at Cloudflare. Let's Encrypt allows 50 new certificates a week for `metro.box`, far
above our needs.

**How Caddy reaches an agent.** Caddy runs on the host's network, and every container publishes
its port on the host's loopback only: api, mcp and gateway on fixed ports, each agent on its own
port (`agent.sh` picks one and keeps it in `/srv/agents/<agent>/port`). A sandbox cannot reach the
host's loopback, and the `agents` network keeps sandboxes apart, as today. `agent.sh` writes one
site file per agent, `/etc/metro/agents/<agent>.caddy`:
`<node>.agents.metro.box { reverse_proxy 127.0.0.1:<port> { flush_interval -1 } }`, which the
Caddyfile imports, and reloads Caddy.

**The daemon without Funnel** (a CLI change, so a beta): `metro serve --public-url <url>` and
`metro service install --public-url <url>` need no Tailscale. The daemon then listens on the
sandbox's own network, not only on 127.0.0.1 (the existing `METRO_HTTP_HOST`), and names itself
with that url in upload commands, attachment links and the Threema callback (the existing
`METRO_PUBLIC_URL`, `publicBaseUrl` in `files/attach-serve.ts`). `metro service install` skips
the Tailscale hardening in that mode. **The agent key stays refused from outside**: Caddy always
sets `x-forwarded-for` and `x-forwarded-host`, so `cameThroughProxy` refuses the key exactly as it
does behind Funnel. The page and the api need no change: neither treats a `ts.net` address
specially, and an agent is added by opening `https://metro.box/#/<its address>`, as for
`metro-gvatest` on 2026-12-16. `agent.sh` hands the address to the sandbox, and its first boot
passes it to `metro service install`.

**Deploys pull, never push.** The GitHub workflow only builds the images and pushes them to GHCR
(by hand until step 5, then on every push to `main`). The images are public (all four pulled
without a login on 2026-12-16), so the server needs no registry login and GitHub holds no secret
for the server. On the server, `metro-update.timer` runs every minute as `deploy`: when the digest
of `ghcr.io/bonustrack/metro-api:latest` changed, it reads the commit from the image's label, takes
`compose.yml`, `Caddyfile` and `deploy.sh` out of that api image (they ship inside it, so they
always match the images), and runs `deploy.sh <commit>`, which ends by removing the older images of each
service (it keeps the deployed one, the 2 newest others and `latest`; images live in
`/var/lib/containerd` on the system disk, which 244 old images had filled to 95% by 2026-12-19). It never tries the same commit twice by
itself, so a broken deploy is not retried every minute; a rollback is `deploy.sh <older commit>`
over SSH. Checking the images' GitHub build attestation before a deploy is a later step.

**SSH.** The security group opens TCP 22 again, to everyone, and only keys get in (password and
root login are off in Ubuntu's cloud image; checked when it opens). Once SSH works from the Mac,
Tailscale leaves the server: `tailscale logout`, the package removed, and `tag:metro-host`,
`tag:ci` and their SSH rules taken out of the tailnet policy.

**What changes in the code.** `packages/cli` (`--public-url` for `serve` and `service install`, no
Tailscale lookup in that mode), `deploy/agent` (no Tailscale in the image, the port, the site file,
the address at first boot), `deploy/infomaniak` (compose with loopback ports and Caddy on the
host's network, the Caddyfile's import, `metro-update` and its timer in `host-setup.sh`, no
Tailscale), the `Dockerfile`'s `api` stage (ships the deploy files), the workflow (no deploy job), the
README and this file. After the last EC2 agent: the Funnel code (`net/tunnel.ts`, the Tailscale
checks in `serve.ts`, `tailscale-guard.ts`), the launcher's Tailscale keys
(`METRO_TAILSCALE_CLIENT_ID`, `METRO_TAILSCALE_CLIENT_SECRET`, `METRO_LAUNCH_TAILNET`) and the
CLAUDE.md rule "One public address per box: Tailscale Funnel". Done on 2026-12-18 (step 8):
`metro serve` and a new `metro service install` now refuse to start without `--public-url`.

**Still open.** Voice calls use WebRTC on UDP ports 40000 to 40100, which a sandbox does not get
today (with or without Tailscale): each agent would need its own UDP range and a security group
rule, if an agent that takes calls moves. A Threema channel's callback url names the agent's
address (Andy's `*ANDY555`): after the move, its channel page shows the new url, which is pasted
again at gateway.threema.ch.

## Steps

1. **Less orders the server**. Done on 2026-12-16 in Horizon (https://api.pub2.infomaniak.cloud/horizon,
   project `PCP-WLTN3WB`, region `dc3-a`): instance `metro` (`a16-ram64-disk50-perf1`, Ubuntu
   24.04, zone `dc3-a-09`, its address on `ext-net1`), volume `metro-data` (600 GB perf1), security
   group `metro-host`, key pair `less-mac`. Quota level 2 is still to ask for: level 1's 64 GB are
   all in use.
2. **Set up the server** (`deploy/infomaniak/README.md`): `host-setup.sh` ran on 2026-12-16
   (`/srv` on the volume, Docker, gVisor, the metadata guard, Tailscale installed). The same day the
   server joined the tailnet as `metro` with `tag:metro-host` (the policy gained `tag:metro-host`,
   `tag:ci` and their SSH rules) and public SSH was closed in the security group. The secrets of
   the three Fly apps were copied into `/etc/metro/*.env` (names and lengths checked, no value
   shown).
3. **Test gVisor with a new test agent**, never a live one. Done on 2026-12-16 with
   `metro-gvatest` (beta.377, still with Tailscale): the daemon starts, a metro.box chat ran a
   worker, the Funnel address answered from outside, the terminal, a Telegram bot both ways, a
   file sent back (`hello.txt`), the memory routine as cron runs it, ffmpeg. One bug found: on a
   new server the session stopped right after each start until the daemon restarted, since the
   agent's `.metro` folder was group-writable (fixed in #610). Go for the agents.
4. **Drop Tailscale on the server** (see Without Tailscale): the daemon's `--public-url` in a
   beta, the image and `agent.sh` without Tailscale, Caddy and the loopback ports, the
   `*.agents.metro.box` record, `metro-update`, public SSH with keys; then `metro-gvatest` is made
   again without Tailscale and the step 3 checks run once more at its new address. Then Tailscale
   leaves the server. Done on 2026-12-16: `--public-url` shipped in beta.379
   (#611), the `*.agents.metro.box` record and public SSH (keys only) were added, and
   `metro-gvatest` was made again from the new image at https://metro-gvatest.agents.metro.box,
   behind a temporary Caddy (`agent-caddy`, agent sites only, until the origin certificate is on
   the server; it is stopped before step 5's Caddy starts). Its row was pointed there by SQL. A
   metro.box chat ran a worker, a Telegram bot sent a file back, the terminal worked, the agent
   key is refused through Caddy and its port is closed from outside. One thing found: a sandbox
   switched in place from Tailscale keeps its old `metro.service`, since `metro service install`
   never rewrites an existing unit, so it went before the first boot ran again. A moved agent
   starts with no unit, so this applies to `metro-gvatest` only. Then the server logged out of the
   tailnet and Tailscale was uninstalled; SSH is the public address with keys only.
5. **Run the services in Geneva beside Fly**, on test host names, against today's database. No
   traffic moves. Started on 2026-12-16: `metro-update` deployed `92badeac` at
   `api-gva.metro.box` (through Cloudflare), `mcp-gva.metro.box` and `gateway-gva.metro.box`, and
   each answered `/health`. Two things found: the services listened on their containers' loopback,
   since `fly.toml`'s `[env]` is not in the env files (#614); Caddy served the origin certificate
   to mcp and gateway instead of getting Let's Encrypt ones, and never saw a new `Caddyfile` (both
   fixed in the deploy files). Then the database refused connections (53300): PlanetScale's
   `max_connections` is 25, 3 of them kept for its superuser, Fly holds up to 20 (four per copy)
   and Geneva added 20 more. Fly's gateway logged one failed request. The Geneva services were
   stopped within minutes. Then every service, Fly's included, moved to PlanetScale's PgBouncer
   (port 6432, `docs/rules/DATABASE.md`), and Geneva ran again beside Fly with 11 of the 25
   connections in use. A tool list through `mcp-gva` and a model call through `gateway-gva` worked
   with the test agent's token, with no warning in any log. Done on 2026-12-16.
6. **Switch the services, one window**: api, mcp and gateway's DNS points to Geneva. The database
   already moved to PlanetScale Frankfurt, on its own (`docs/DATABASE-FRANKFURT.md`, done on
   2026-12-15 at 17:54 UTC), so this window changes only where the services run. The database
   password changes in the same window: the Geneva env files get the new one, and Fly's three apps
   get it staged (`fly secrets set --stage`), so the way back still works. The order (2026-12-17):
   1. Fly stops deploying: Fly's GitHub app no longer deploys the app `metro` (Fly dashboard),
      `mcp.yml` and `gateway.yml` deploy to Fly only by hand, and every push to `main` builds the
      Geneva images (`infomaniak.yml`).
   2. `metro-update.timer` is enabled, and Geneva runs the commit that made step 1.
   3. The three DNS records are written down for the way back: `mcp.metro.box` and
      `gateway.metro.box` are DNS only, CNAME `metro-mcp.fly.dev` and `metro-gateway.fly.dev`,
      TTL 300; `api.metro.box` is proxied.
   4. `API_HOST` leaves `/etc/metro/caddy.env` and Caddy is made again, so it serves
      api.metro.box with the origin certificate; then `api.metro.box` becomes A
      `195.15.202.75`, proxied. Cloudflare switches at once.
   5. `mcp.metro.box` and `gateway.metro.box` become A `195.15.202.75`, DNS only; then `MCP_HOST`
      and `GATEWAY_HOST` leave `caddy.env` and Caddy is made again, and gets their Let's Encrypt
      certificates in under a minute (Let's Encrypt must see the new address first, so this order
      cannot be reversed). A client that reaches the server before that sees a TLS error and tries
      again.
   6. Checks: the three `/health`, a tool list and a model call through the real names, sign-in
      on metro.box, Geneva's logs, Fly's traffic going down.
   7. Once Fly serves nothing (boxes keep connections open, so an hour at least), Less scales its
      three apps to zero.
   Done on 2026-12-17 (UTC): Fly stopped deploying (#617), `metro-update.timer` deployed
   `c24ca2ba`, `api.metro.box` became A `195.15.202.75` at 06:07, and `mcp.metro.box` and
   `gateway.metro.box` became CNAME `mcp-gva.metro.box` and `gateway-gva.metro.box` (DNS only) at
   about 06:17 and 06:19, rather than A records, so the server's address is written in one place.
   Caddy got their Let's Encrypt certificates within a minute. The checks passed: the three
   `/health`, a tool list and a model call (3 s) through the real names with the test agent's
   token, 401 without a key, metro.box's pages, no warning in Geneva's logs. One thing found: a box
   keeps its open connections to Fly after the DNS change, so Emma kept calling Fly's mcp and
   gateway until her daemon was restarted from her machine page at 06:23; from 06:24 Fly served
   nothing. Fly's three apps were scaled to zero at 06:47, after a 9-minute check of the database
   pooler from Geneva (162 queries, no error). Then a second thing was found: the long polls of six
   boxes (the approval relay and the event inbox of Alice, Tony, Andy, Pat, Lisa and Rosa) had
   stayed on Fly, which logs nothing for them, and Fly's edge, with no machine left, answered them
   with an error but kept their connections open, so they never looked up the new address. Their
   daemons were restarted from their machine pages (06:54 to 06:56) and moved at once; nothing was
   lost, since approvals and events wait in the database. The signed requests each agent makes
   (`agent_nonces`) showed which boxes had stopped polling. **After moving a name a box keeps a
   connection to, restart the boxes' daemons before the old servers go.** The database password
   was rotated at 07:27: Less reset the default role's credentials in PlanetScale and typed the new
   password into `metro-db-password` on the server (a hidden prompt that rewrites the three env
   files and restarts the services), then staged it on Fly's three apps; requests failed for under
   a minute.
   **The way back**: the three records as written down, the Fly apps scaled back (api 1, mcp 2,
   gateway 2), Fly's GitHub deploys of `metro` on again. Fly stayed scaled to zero as the way back until 2026-12-29, when its files and workflows left the repo: there is no way back to Fly any more.
   **api.metro.box left Cloudflare's proxy the same day.** From Less's network (Cloudflare's
   Singapore edge), page calls stalled for 4 to 16 s at a time, every one of a page's calls
   released at the same moment, and once even Cloudflare's own `/cdn-cgi/trace` took 7.5 s, while
   the same calls straight to the server took about 0.2 s and the api answered each in under
   250 ms. So the api is DNS only like mcp and gateway: Caddy serves it the Let's Encrypt
   certificate it already held and accepts anyone, and the record became A `195.15.202.75`, DNS
   only. The way back: revert that change to the `Caddyfile` (the origin certificate and
   `CLOUDFLARE_RANGES` stay in `/etc/metro` until 2026-12-24), then proxy the record again.
   **Leaving Cloudflare also lost its compression**, and nothing else compressed the api's answers:
   on 2026-12-19 a chat of 500 messages read as 739 KB of plain JSON, headers after 0.6 s and the
   body after 8 to 15 s more from Less's network. Caddy now compresses api.metro.box
   (`encode zstd gzip` in the `Caddyfile`; that chat is 209 KB gzipped).
7. **Move the agents one at a time**, Tony first (done 2026-12-17), with `deploy/agent/move-out.sh`
   (steps in `deploy/infomaniak/README.md`, Agents):
   1. Copy while the agent runs, then stop it on EC2 (`move-out.sh stop`: refuses while it works;
      its Tailscale stays up), copy again and verify by checksum: 0 differences. The copy goes
      straight to the server over SSH, with a key made for that move and removed after it: the
      two homes without Metro's `node_modules`, the agent's crontab and systemd jobs, and a spare
      copy of the rest in `from-ec2/`. Not `/var/lib/tailscale`.
   2. `agent.sh own <name>`, then `agent.sh start <name> <node> <memory>`: it answers at
      `https://<node>.agents.metro.box`.
   3. Less points the agent's row at the new address and clears its AWS columns in one SQL
      statement (`host`, `instance_id`, `launch_region`, `aws_connection`), so metro.box reaches
      the new address and Delete never touches AWS. Seven moves do not justify a new route.
   4. Check it: its page, a chat, its channels; paste a Threema callback again (see Without
      Tailscale).
   5. Keep the EC2 instance stopped for a week, then terminate it and remove its tailnet node.
   **Never run both at once**: XMTP and WhatsApp allow one writer. Tony's move found what the
   script now does: the stores' `runtime.json` and `runner.json` kept them from copying Metro's
   modules once `node_modules` was left out (the daemon and the session restarted in a loop until
   both were removed), the agent's two timers had to be copied by hand, and the stop script ended
   early when no agent process was left.
   **Done on 2026-12-18**: every agent runs on the Geneva server, Lisa and Emma included, and no
   agent is on EC2. `move-out.sh` left the repository the same day (step 8); the steps above stay as
   the record. What remains of sub-step 5 (terminate each stopped instance after its week, remove its
   tailnet node) is in step 8.
8. **Clean up**: the Fly apps, `fly.toml` files and Fly workflows, `fly-oidc.ts`, the test names
   (`mcp.metro.box` and `gateway.metro.box` become A `195.15.202.75` before `mcp-gva` and
   `gateway-gva` go, and `api-gva` goes); after the last
   agent, the AWS launcher, its charts, the AWS access, the Funnel code and the tailnet.
   **The code part after the last agent is done on 2026-12-18**: Launch on AWS, resize and disk
   growth, the CloudWatch charts and the daemon's sender, the machine's Insights tab, connected AWS
   accounts with `fly-oidc.ts` and the STS access, the AWS part of Delete (Delete now only removes
   the agent's row), `sigv4`, Tailscale Funnel and every Tailscale check, `move-out.sh`, and the
   `METRO_SESSIONS_AGENTS` switch (api.metro.box saves every agent's sessions); see
   `docs/rules/REMOVED.md`. **The Fly part of the repo is done on 2026-12-29**: the three `fly.toml`
   files, `mcp.yml` and `gateway.yml`; Less deletes the three Fly apps and the GitHub secrets
   `FLY_API_TOKEN` and `FLY_GATEWAY_API_TOKEN` by hand. `metro serve` and a new `metro service install` now need
   `--public-url`. Left for Less, by hand:
   1. Delete the env vars nothing reads any more from `/etc/metro/*.env`: `METRO_AWS_ROLE_KEY_ID`,
      `METRO_AWS_ROLE_KEY_SECRET`, `METRO_AWS_ROLE_ARN`, `METRO_AWS_ACCESS_KEY_ID`,
      `METRO_AWS_SECRET_ACCESS_KEY`, `METRO_AWS_TEMPLATES`, `METRO_LAUNCH_TAILNET`,
      `METRO_TAILSCALE_CLIENT_ID`, `METRO_TAILSCALE_CLIENT_SECRET` and `METRO_TAILSCALE_AUTH_KEY`.
      `METRO_SESSIONS_AGENTS` stays until 2026-12-24, and Fly's secrets stay as they are until the
      Fly apps go: Fly and an older api image still run the code with the sessions switch, where an
      unset `METRO_SESSIONS_AGENTS` stops every agent's session saving.
   2. In AWS, delete the access key of the IAM user `metro-api-key`, then that user, the role
      `metro-api` and Fly's OIDC provider (the CloudFormation stack `metro-identity` made the
      three), and the `metro-access` and `metro-box` roles where they were made (the
      `metro-access` template). Both templates left the repo on 2026-12-18; git history keeps them.
      Keep every Amazon Bedrock API key and its IAM user: a Bedrock model connection uses its own
      key, never this role.
   3. Terminate each stopped EC2 instance once its week is over (step 7.5).
   4. Remove the old box nodes and the launcher's OAuth client from the tailnet.
   5. One deploy after this one, the migration that drops the `agents` columns `instance_id`,
      `launch_region`, `launched_at` and `aws_connection` and the tables `aws_connections` and
      `aws_external_ids` (CLAUDE.md, Database: a column drop ships one deploy after the code stops
      naming it), and only once the Fly apps are gone (2026-12-24): Fly runs older code that still
      reads these columns, so after the drop it could no longer serve as the way back. Until then,
      deleting an organization leaves its rows in the two tables, which nothing reads.

## Risks

- **One server**: if it fails, every agent and every service stops. Infomaniak live-migrates VMs;
  the nightly backup and the images rebuild a server in about an hour.
- **gVisor unknowns**: Bun, tmux, systemd, sudo, a chat with workers and channels work (see The
  agent sandbox and step 3). A published port into a gVisor sandbox is checked in step 4.
- **SSH open to the internet**: key only, so scans cannot get in, but they will fill the log. The
  key lives on Less's Mac; Horizon's console is the way in without it.
- **New addresses**: a person or a service that saved an agent's old `ts.net` address (a webhook,
  a Threema callback) has to take the new one; chat and approval links are unaffected.
- **2027 prices** triple the server above 8 GB; still below today's bill.
- **21 ms per query** from Geneva: a request with many queries in a row stays slower than in
  `iad` before 2026-12-14, and slower than today's Fly `fra`, in the database's own region;
  batching the queries of a session save is a later fix.

## Decided after review (Less, 2026-12-14)

- **Server size: `a16_ram64`** (16 vCPU, 64 GB) with a 600 GB perf1 volume.
- **New agents are sandboxes on the Infomaniak server.** Launch on AWS, its CloudWatch charts and
  connected AWS accounts go once the last agent has left AWS (done on 2026-12-18).
- **AWS access off Fly: a temporary access key** on the server, allowed only to take on Metro's
  existing AWS role (`metro-api`), which keeps reaching connected accounts as today. Less makes it;
  it is deleted with the last EC2 server. The code stopped reading it on 2026-12-18; deleting the
  key is in step 8.
