# syntax=docker/dockerfile:1.7-labs
# The three hosted services, one image each, picked with the SERVICE build argument:
#   api      api.metro.box: sign-in, the server list and the AWS launcher, on :8420
#   mcp      mcp.metro.box: the one MCP endpoint every agent uses for its organization connectors, on :8430
#   gateway  gateway.metro.box: the model router every agent and access key goes through, on :8440
# Build it from the repository root, which must hold every workspace manifest:
#   docker build --build-arg SERVICE=mcp .
# No build step: each service runs from source via `bun apps/<service>/src/server.ts`.
ARG SERVICE

FROM oven/bun:1.4.0 AS base

WORKDIR /app

# Postgres over TLS and the HTTPS calls to connector vendors and model providers need the
# system cert store, which the oven/bun image ships without.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# 1) Runtime deps only (cached unless a manifest/lockfile changes). Bun transpiles TS at runtime,
#    so devDeps (tsc/eslint) are not needed in the image. Copy the root workspace manifest +
#    lockfile + turbo config + EVERY workspace manifest (apps/* + packages/*) so Bun resolves the
#    full workspace and hoists the @metro-labs/* symlinks before the rest of the source is copied.
#    The `COPY --parents` glob (BuildKit/dockerfile:1.7-labs) preserves each manifest's path and
#    matches new workspace packages automatically, so adding a station can never again silently
#    break the frozen install.
COPY package.json bun.lock turbo.json ./
COPY --parents apps/*/package.json packages/*/package.json ./
# The root patchedDependencies (apps/app's Expo patches) must exist for the frozen install to
# resolve, even though no service installs those packages.
COPY patches ./patches
# --filter installs only what the service and the packages it depends on need: no station SDK
# and no daemon ever lands in a hosted image (the api: 68 packages and 168 MB instead of the whole
# workspace at 1.5 GB, measured 2026-09-09). drizzle-kit is the api's alone (migrations run from
# apps/api only) and stays in apps/api/node_modules/.bin, where the migration command finds it.
ARG SERVICE
RUN bun install --frozen-lockfile --production --filter @metro-labs/${SERVICE}

# 2) Only the sources the service runs. The daemon, the stations and the page never enter.
COPY apps/${SERVICE} ./apps/${SERVICE}
COPY packages/core ./packages/core
COPY packages/http ./packages/http
COPY packages/connectors ./packages/connectors

# METRO_HTTP_HOST=0.0.0.0 so the proxy in front can reach the app.
ENV METRO_HTTP_HOST=0.0.0.0 \
    METRO_LOG_LEVEL=info

# CMD, never ENTRYPOINT: the migrate container's command (and Fly's release_command) replaces
# CMD only, so an ENTRYPOINT would boot a SECOND server there instead of running the migration,
# and never exit.
FROM base AS api
# The Geneva server takes compose.yml, the Caddyfile and deploy.sh out of the api image.
COPY deploy/infomaniak/compose.yml deploy/infomaniak/Caddyfile deploy/infomaniak/deploy.sh ./deploy/infomaniak/
EXPOSE 8420
CMD ["bun", "/app/apps/api/src/server.ts"]

FROM base AS mcp
# Metro's own skills and rules (METRO.md, STAGE.md, MEMORY.md), served by the skill tool and
# metro/rules. One copy in the repo: the CLI package ships METRO.md from the same folder.
COPY packages/cli/skills ./packages/cli/skills
ENV METRO_HTTP_PORT=8430
EXPOSE 8430
CMD ["bun", "/app/apps/mcp/src/server.ts"]

FROM base AS gateway
COPY packages/inference ./packages/inference
ENV METRO_HTTP_PORT=8440
EXPOSE 8440
CMD ["bun", "/app/apps/gateway/src/server.ts"]

FROM ${SERVICE}
