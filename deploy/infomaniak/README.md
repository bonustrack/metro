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

1. **Disk and system**: Ubuntu 24.04, the data volume mounted at `/srv`, Docker Engine from
   Docker's apt repository.
2. **Tailscale** on the server, tagged `tag:metro-host`, with Tailscale SSH. The tailnet policy lets
   `tag:ci` reach it as the user `deploy`. No public SSH.
3. **The `deploy` user**: in the `docker` group, owns `/srv/metro`, and is logged in to GHCR
   (`docker login ghcr.io`) with a token that can only read packages.
4. **Secrets** in `/etc/metro/api.env`, `mcp.env`, `gateway.env` (owner root, group deploy, mode
   640): the names listed by `fly secrets list` for the apps `metro`, `metro-mcp` and
   `metro-gateway`. Less sets the values; they never go through a chat or the repository.
5. **`/etc/metro/caddy.env`**: `ACME_EMAIL`, and `CLOUDFLARE_RANGES` with every range of
   https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6, separated by spaces.
   `API_HOST`, `MCP_HOST` and `GATEWAY_HOST` only while testing under other names.
6. **`/etc/metro/origin/cert.pem` and `key.pem`**: a Cloudflare origin certificate for
   `metro.box` and `*.metro.box` (Cloudflare, SSL/TLS, Origin Server).
7. **Firewall**: 80 and 443 (TCP) and 443 (UDP) open, nothing else.
8. **GitHub**: the secrets `TS_OAUTH_CLIENT_ID` and `TS_OAUTH_SECRET` (a Tailscale OAuth client
   allowed to make `tag:ci` keys) and the variable `INFOMANIAK_HOST` (the server's tailnet name).

## At the switch

The workflow gains `push: branches: [main]` with deploy on, and the Fly workflows (`mcp.yml`,
`gateway.yml`) and the `fly.toml` files go, after the week Fly stays scaled to zero.
