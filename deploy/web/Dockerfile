# syntax=docker/dockerfile:1.7-labs
# metro.box, the Expo web export of apps/app, served by Caddy on :8450 on the Geneva server.
# Build it from the repository root:
#   docker build -f deploy/web/Dockerfile --build-arg GIT_COMMIT=$(git rev-parse HEAD) .
FROM oven/bun:1.4.0 AS bun

FROM node:22-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s bun /usr/local/bin/bunx
WORKDIR /app
COPY package.json bun.lock turbo.json ./
COPY --parents apps/*/package.json packages/*/package.json ./
COPY patches ./patches
RUN bun install --frozen-lockfile --filter @metro-labs/app
COPY apps/app ./apps/app
COPY packages/client ./packages/client
COPY packages/core ./packages/core
COPY deploy/web/compress.mjs ./deploy/web/compress.mjs
ARG GIT_COMMIT
ARG GIT_COMMIT_TIME
RUN test -n "$GIT_COMMIT" && (cd apps/app && bunx expo export --platform web --output-dir dist) && node deploy/web/compress.mjs apps/app/dist

FROM caddy:2.11
COPY deploy/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/app/dist /srv
RUN caddy validate --config /etc/caddy/Caddyfile
EXPOSE 8450
