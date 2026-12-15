# api, mcp and gateway on the Infomaniak server

How Metro's three services run on the Infomaniak server (plan: `docs/INFOMANIAK.md`). Nothing
here is live until the switch; Fly still serves api.metro.box, mcp.metro.box and
gateway.metro.box.

- `compose.yml`: two copies of each service and Caddy in front. The images are built from the
  same Dockerfiles Fly uses (`Dockerfile`, `apps/mcp/Dockerfile`, `apps/gateway/Dockerfile`),
  tagged with the commit.
- `Caddyfile`: api.metro.box through Cloudflare's proxy, with a Cloudflare origin certificate,
  accepted only from Cloudflare's addresses; mcp.metro.box and gateway.metro.box DNS only, as
  today, with certificates Caddy gets from Let's Encrypt. Each address goes to its two copies and
  skips a copy whose `/health` fails.
- `deploy.sh <tag>`: pulls the images, runs the migrations once (a failure stops here and
  nothing restarts), then replaces each copy in turn and waits until it is healthy, so one copy
  always serves.
- `.github/workflows/infomaniak.yml`: run by hand. Builds and pushes the three images to GHCR;
  with "deploy" on, joins the tailnet and runs `deploy.sh` on the server.

## Setting up the server once

1. **The server** (Less runs these, or approves them; they cost money from the moment they
   exist): an `a16_ram64` instance of Ubuntu 24.04 in `dc3-a`, a 600 GB volume attached to it,
   one public IPv4, and a security group that lets in only TCP 80 and 443, UDP 443, and SSH from
   Less's address until Tailscale is up.
2. **`host-setup.sh <volume device>`** as root: formats and mounts the volume at `/srv` (Docker's
   data lives there too), installs Docker and gVisor (`runsc` from gVisor's apt repository),
   registers the `runsc-agent` runtime with the flags the sandbox needs, sets Docker's MTU to the
   host's, drops every container's traffic to `169.254.169.254`, makes the `agents` network
   (containers on it cannot reach each other), the `deploy` user and the folders, and installs
   Tailscale. Then `tailscale up --ssh --advertise-tags=tag:metro-host`, and public SSH is closed
   in the security group.
3. **Tailscale policy**: `tag:ci` may reach `tag:metro-host` as the user `deploy`.
4. **GHCR**: the `deploy` user and root log in (`docker login ghcr.io`) with a token that can only
   read packages.
5. **Secrets** in `/etc/metro/api.env`, `mcp.env`, `gateway.env` (owner root, group deploy, mode
   640): the names listed by `fly secrets list` for the apps `metro`, `metro-mcp` and
   `metro-gateway`. Less sets the values; they never go through a chat or the repository.
6. **`/etc/metro/caddy.env`**: `ACME_EMAIL`, and `CLOUDFLARE_RANGES` with every range of
   https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6, separated by spaces.
   `API_HOST`, `MCP_HOST` and `GATEWAY_HOST` only while testing under other names.
7. **`/etc/metro/origin/cert.pem` and `key.pem`**: a Cloudflare origin certificate for
   `metro.box` and `*.metro.box` (Cloudflare, SSL/TLS, Origin Server).
8. **GitHub**: the secrets `TS_OAUTH_CLIENT_ID` and `TS_OAUTH_SECRET` (a Tailscale OAuth client
   allowed to make `tag:ci` keys) and the variable `INFOMANIAK_HOST` (the server's tailnet name).

## Agents

`deploy/agent/Dockerfile` is one agent's whole server: Ubuntu 24.04 with systemd as its first
process and what an EC2 server gets from `apps/api/src/aws/user-data.ts`. `deploy/agent/agent.sh`
runs one as root on the server: `agent.sh start <name> <node name> <memory>` makes
`/srv/agents/<name>/{metro,agent,tailscale,cron,units}`, mounted at `/var/lib/metro`,
`/home/agent`, `/var/lib/tailscale`, `/var/spool/cron` and `/etc/systemd/system`, and starts the
container `agent-<name>` in gVisor with that memory cap; it refuses while that container runs, so a
live agent is never recreated by mistake (`docker stop -t 60 agent-<name>` first, which also takes
a newer image). At boot, `metro-firstboot` runs
`metro service install` when the service or the root side is missing (a first start, or a
container made again from a newer image).

Moving an agent from EC2 (one at a time, never both running):
1. On the EC2 server: `systemctl stop metro`, then `systemctl stop tailscaled`.
2. Copy `/var/lib/metro`, `/home/agent`, `/var/lib/tailscale` and `/var/spool/cron` to
   `/srv/agents/<name>/{metro,agent,tailscale,cron}` over Tailscale (`rsync -aHAX`, as root on both
   sides).
3. `agent.sh own <name>`, then `agent.sh start <name> <its node name> <memory>`.
4. Check: `/api/mode` answers on its Funnel address, a chat message gets a reply, the memory routine
   and scheduled jobs are listed. Keep the EC2 instance stopped for a week, then terminate it in
   the AWS console and clear the row's instance id.

## At the switch

The workflow gains `push: branches: [main]` with deploy on, and the Fly workflows (`mcp.yml`,
`gateway.yml`) and the `fly.toml` files go, after the week Fly stays scaled to zero.
