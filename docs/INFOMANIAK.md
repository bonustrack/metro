# Moving Metro to Infomaniak (plan, 2026-12-14)

Metro's services leave Fly.io and its agents leave AWS. Everything runs on one Infomaniak server in
Switzerland, and the database stays on PlanetScale, moved to Frankfurt. This plan replaces the
hosting parts of `docs/HOSTED-SESSIONS.md` (one server and one database per organization) and of
`docs/HOSTED-AGENTS.md`. Nothing here is built yet.

## Decisions (Less, 2026-12-14)

- **Leave Fly**: api.metro.box, mcp.metro.box and gateway.metro.box move to Infomaniak.
- **One Infomaniak server for everything**: the three services and every agent, in Geneva. Chosen
  over one server per organization, knowing a single server is a single point of failure.
- **Each agent's whole server moves into its own gVisor sandbox**: daemon, Claude Code, channels,
  files, as they are today. The per-chat sandboxes of `HOSTED-SESSIONS.md` are not the first step.
- **gVisor, not microVMs**: Firecracker needs `/dev/kvm`, which Infomaniak VMs do not give (see
  Facts). Anthropic runs claude.ai code "in a gVisor container on isolated infrastructure".
- **The database stays on PlanetScale and moves to Frankfurt** (Less: "Frankfurt for db is
  acceptable"). Only the server has to be in Switzerland.
- **Every agent moves, Stage Labs first**, one agent at a time: Tony, Alice, Chen, Emma, then
  Anderra's Andy and Suzy, then MCI's Lisa and Rosa.

## Why now

On 2026-12-14 api.metro.box moved from Fly `iad` to `fra` while the database stayed in AWS
us-east-1, so every query crosses the Atlantic (about 90 ms). Emma's session upload went from one
4 MB save every 3 s to one every 10 s (7 to 9 s per save, measured on her server). From Geneva,
Frankfurt is about 21 ms away.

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
  Tunnel too. That is why gateway.metro.box is DNS only today (a quiet model stream would be cut);
  api.metro.box goes through Cloudflare's proxy, and its long polls hold 25 s.

## The shape

```
Cloudflare DNS (api proxied, gateway DNS only)           Tailscale Funnel (each agent's address)
            |                                                          |
   Infomaniak, Geneva: one VM, Ubuntu 24.04, Docker                    |
   - Caddy on 443, routing by host name                                |
   - api x2, mcp x2, gateway x2: plain containers, our own code        |
   - one gVisor (runsc) container per agent  <--------------------------
       inside: tailscaled (userspace), cron, `metro serve` as metro,
       Claude Code as agent, the root helper; its data on the host volume
   - a data volume: /srv/agents/<agent>/{metro,agent,tailscale}
            |
PlanetScale Postgres, Frankfurt (eu-central-1)
```

- **Size**: today's agents use about 1 GB of RAM each (2 vCPU each; Emma has 15 GB and 4 vCPU, and
  uses about 2), plus 6 to 50 GB of disk each and 268 GB for Emma. With 3 GB per sandbox (6 for
  Emma) and 6 GB for the services, 64 GB leaves room for peaks. Recommended `a16_ram64` with a
  600 GB perf1 volume and one IPv4: about EUR 110 a month now, 228 from 2027. Today Fly and the
  EC2 servers cost roughly USD 400 a month (an estimate from list prices). Resizing restarts every
  agent, so start with room.
- **Ingress for the services**: Caddy on 443 routes by host name. api and mcp keep their DNS
  setting of today (api through Cloudflare's proxy, with a Cloudflare origin certificate, and Caddy
  accepts it only from Cloudflare's ranges). gateway.metro.box stays DNS only, so Caddy holds a
  Let's Encrypt certificate for it and answers anyone, as Fly does today. SSH only over
  Tailscale. Two containers per service behind Caddy, so a deploy restarts one at a time (today
  one api machine leaves an 8 s gap at every deploy).
- **Agents keep their address**: the sandbox carries the box's Tailscale state, so its node name,
  Funnel address and agent key stay the same, and metro.box needs no change to reach it.
- **Backups**: a daily snapshot of the data volume to Infomaniak S3 in the other data centre.
  Sessions and memory already live in Metro's database.

## What replaces Fly

| Fly today | On Infomaniak |
| --- | --- |
| Merge to main deploys api (and mcp, gateway) | One GitHub workflow: build the three images, push to GHCR, join the tailnet with an ephemeral key, run `deploy.sh` on the server |
| `release_command` runs migrations | `deploy.sh` runs `db:migrate` in a one-off container first; a failure stops the deploy and the old containers keep serving |
| Health checks and restarts | Docker health checks, `restart: always`, Caddy drops a failing container |
| Fly secrets | One root-only env file per service on the server |
| Fly OIDC token for AWS (`fly-oidc.ts`, `metro-identity.yaml`) | Needed only while agents remain on AWS (launch, resize, delete, CloudWatch charts): an IAM Roles Anywhere certificate, or an access key for that window. Both go with the last EC2 server |
| `FLY_MACHINE_ID` in the gateway | The container's host name |
| `fly logs` | `docker logs` and journald on the server |

## The agent sandbox

One image, built from what `apps/api/src/aws/user-data.ts` installs on an EC2 server today:
Node 22, Bun 1.4, Tailscale, tmux, cron, sudo, git, Python, ffmpeg, the three users (root, metro,
agent), the sudo rules and the root helper. No systemd: a small starter runs tailscaled
(`--tun=userspace-networking`), cron, and `metro serve` as metro, and restarts `metro serve` when
it exits (75 respawns, 76 parks, as today).

What changes in the daemon is small and tolerant already, to check in the test:
- `metro service install` and `systemctl` calls (`metro-user/install.ts`, `tailscale-guard.ts`)
  are not used in a sandbox.
- The memory scope of the Claude session (`session-scopes.ts`, `systemd-run`) gives way to the
  sandbox's own limit.
- CloudWatch sends nothing off EC2, so the Server page has no charts for a moved agent until host
  metrics replace them.

## Steps

1. **Less orders the server**: finish the Infomaniak Public Cloud order (it stopped at phone
   verification on 2026-12-12), ask for quota level 2, then make the VM, volume and IPv4 with the
   commands I write (OpenStack CLI on his Mac). Nothing is bought before he does it.
2. **Set up the server**: Docker, gVisor, Caddy, Tailscale, firewall.
3. **Test gVisor with a new test agent**, never a live one: the daemon starts, Claude Code runs a
   turn with workers, the Funnel address answers from outside, the terminal, an upload, a
   Telegram bot channel, the memory routine from cron, ffmpeg. Go or no-go for the agents.
4. **Run the services in Geneva beside Fly**, on test host names, against today's database. No
   traffic moves.
5. **Switch the services, one window**: Less copies the database to a PlanetScale branch in
   Frankfurt; the services' `DATABASE_URL` points there, and api, mcp and gateway's DNS points to
   Geneva. Fly stays scaled to zero for a week as the way back, then goes.
6. **Move the agents one at a time**, Tony first: stop the EC2 server (`systemctl stop metro`,
   then tailscaled), copy `/var/lib/metro`, `/home/agent` and `/var/lib/tailscale` to the server
   over Tailscale, start its sandbox, check it, keep the EC2 instance stopped for a week. **Never
   run both at once**: XMTP and WhatsApp allow one writer, and two copies of a Tailscale node
   collide. Then the instance is terminated in the AWS console and its row's instance id cleared,
   since Delete on metro.box would remove the agent too.
7. **Clean up**: the Fly apps, `fly.toml` files and Fly workflows, `fly-oidc.ts`; after the last
   agent, the AWS launcher, its charts and the AWS access.

## Risks

- **One server**: if it fails, every agent and every service stops. Infomaniak live-migrates VMs;
  the volume snapshot and the image rebuild a server in about an hour.
- **gVisor unknowns** (Bun, tmux, Tailscale Funnel in userspace): step 3 tests them before any
  live agent moves.
- **2027 prices** triple the server above 8 GB; still below today's bill.
- **21 ms per query** from Geneva: a request with many queries in a row stays slower than in
  `iad` before 2026-12-14; batching the queries of a session save is a later fix.

## Open decisions

- Server size: 64 GB (recommended) or 32 GB.
- After the move, what metro.box offers instead of Launch on AWS and connected AWS accounts:
  agents launched as sandboxes on the Infomaniak server (recommended), or keep AWS for customers
  who want their own account.
