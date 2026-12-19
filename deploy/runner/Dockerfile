# One agent's runner sandbox (docs/RUNNER-SANDBOXES.md, Step 2 design): the published CLI at
# METRO_VERSION with its Agent SDK runner prepared (so `metro runner` downloads nothing), Codex
# and Antigravity's agy at the versions pinned below, ripgrep and Bun. Built by publish-cli.yml
# right after each npm publish; deploy/agent/agent.sh runs it beside its agent.
FROM oven/bun:1.4.0-slim AS bun

FROM node:22-bookworm-slim

ARG METRO_VERSION
ARG CODEX_VERSION=0.177.1
ARG AGY_BUILD=1.6.1-5833254750781440
ARG AGY_SHA512=30b9f46b8d3574f6b264ea4599d98ef026e32b46e0bcb1605221d8e2796968adf7ab5e5fafefde73719bca5fc3cc481fdc2716061d0463c76961533e3ebcf2c0

LABEL org.opencontainers.image.version=$METRO_VERSION

ENV METRO_RUNNER_STORE=/opt/metro/sdk-runner \
    DISABLE_AUTOUPDATER=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

RUN echo "$METRO_VERSION" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+-beta\.[0-9]+' \
       || { echo "runner: METRO_VERSION must be a published CLI version, like 0.1.0-beta.398" >&2; exit 1; } \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl ripgrep tini \
    && curl -fsSL -o /tmp/agy.tar.gz "https://storage.googleapis.com/antigravity-public/antigravity-cli/$AGY_BUILD/linux-x64/cli_linux_x64.tar.gz" \
    && echo "$AGY_SHA512  /tmp/agy.tar.gz" | sha512sum -c --quiet - \
    && tar -xzf /tmp/agy.tar.gz -C /tmp antigravity \
    && install -m 755 /tmp/antigravity /usr/local/bin/agy \
    && rm -f /tmp/agy.tar.gz /tmp/antigravity \
    && apt-get purge -y --auto-remove curl \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --ignore-scripts "@stage-labs/metro@$METRO_VERSION" "@openai/codex@$CODEX_VERSION" \
    && npm cache clean --force \
    && rm -rf /root/.npm /tmp/* \
    && useradd --uid 10001 --user-group --create-home --home-dir /home/runner --shell /bin/bash runner \
    && install -d -o runner -g runner /opt/metro "$METRO_RUNNER_STORE"

USER runner
ENV HOME=/home/runner SHELL=/bin/bash
WORKDIR /home/runner

RUN BUN_INSTALL_CACHE_DIR=/tmp/bun-cache metro agent --prepare \
    && [ "$(metro version)" = "$METRO_VERSION" ] \
    && codex --version \
    && agy --version \
    && rg --version \
    && rm -rf /tmp/* \
    && find /home/runner -mindepth 1 -delete

EXPOSE 8421
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["metro", "runner"]
