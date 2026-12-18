# Metro

Metro lets a Claude Code agent hold real conversations on chat networks while it works.
It is a daemon that runs **on your own machine** (`metro serve`). It bridges these chat
networks to Claude Code through MCP (the Model Context Protocol):

- **xmtp**: end-to-end encrypted DMs and groups on the XMTP network.
- **telegram-bot**: a Telegram bot, through the Bot API.
- **telegram**: a real Telegram **user account**, over MTProto.
- **discord-bot**: a Discord bot.
- **whatsapp**: a real WhatsApp **user account**, through the multi-device Web protocol.
- **threema**: a Threema Gateway ID in end-to-end mode. Messages cost Gateway credits.
- **webhook**: an inbound-only HTTP receiver. The code is there, but the page does not
  offer it yet.

Mail (Gmail, Outlook) reaches an agent as an organization connector with events, not as a
channel ([docs/CONNECTOR-EVENTS.md](docs/CONNECTOR-EVENTS.md)).

Inbound messages reach the Claude Code session as channel events. The agent answers with
the `mcp__metro__*` tools: `send`, `reply`, `react`, `unreact`, `edit`, `delete`, `read`,
`list_members`, `create_group`, `add_members`, `remove_members`, `export_invite`,
`create_upload`, `list_accounts`, `list_channels`, `set_profile` and `get_profile`. Support for each verb
depends on the network; an unsupported verb answers with the reason.

> `telegram` and `whatsapp` sign in as real user accounts. Their stored sessions are
> full-account secrets, both networks may ban an account used this way, and only one
> process may use an account at a time. Use an identity you can dedicate to the agent.

## Find a channel

Use `list_accounts` to choose an account, then call `list_channels` with that account.
It discovers existing conversations without requiring a recent inbound message. The optional
`query` is a case-insensitive substring of a name, ID or line (up to 200 characters).
`limit` defaults to 50 and accepts 1–100. Each entry has an ID, kind, an account-qualified
`metro://` line usable by other tools, and a name when the station knows one.

Follow `next_cursor` with the same account and query to continue. Cursors expire after five
minutes and can also expire after enough other listings or a train restart. Start without a
cursor to refresh. A page can be empty and still have a cursor: continue until the cursor
ends. Directory scans stop at 5,000 source entries and retain bounded metadata rather than
building an unbounded account index.

Always check `capability`: `supported` says whether discovery exists, `source` identifies
remote, local or mixed metadata, and `complete` is false while more pages or coverage gaps
remain. `reason` explains the limitation. Exhausting a local cache does not make it complete.
Telegram user accounts can enumerate dialogs; other stations may have installation-local
conversations, observed bot chats, cached direct chats or missing archived threads. Webhooks
explicitly report discovery as unsupported. Station READMEs describe the exact coverage.

Results contain channel metadata only, not message bodies, snippets, attachments or contacts.
Discovery never creates a conversation. Account access and the owner's read deny/approval
policy apply before listing; Receive Off only suppresses inbound delivery and does not block
an otherwise permitted explicit lookup.

## The pieces

- **The daemon** (`apps/daemon`) runs on your box. It holds the agent and its channels as
  files under `~/.metro/agents`. It serves MCP, the APIs the page uses and the address
  Claude Code sends its model requests to, and it runs one subprocess ("train") per chat
  network. It has no database.
- **The app** (`apps/app`) manages your boxes: https://metro.box on the web, and the
  same code on Android and iOS. It talks to each daemon directly, over the daemon's own
  public address, and to api.metro.box.
- **api.metro.box** (`apps/api`) runs no chat network. It holds sign-in (with Google or
  Microsoft), organizations and their members, the list of agents, what belongs to the
  organization (connectors, skills, memory, the model setup, the chats on metro.box and
  each agent's sessions).
- **mcp.metro.box** (`apps/mcp`) is the one MCP endpoint through which every agent uses
  the organization's connectors, skills and memory
  ([docs/MCP-SERVER.md](docs/MCP-SERVER.md)).
- **gateway.metro.box** (`apps/gateway`) is the model router: every model request of
  every agent goes through it to the organization's providers
  ([docs/GATEWAY-SERVER.md](docs/GATEWAY-SERVER.md)).

The three services share one Postgres database. Connector and model credentials stay on
them, sealed, and never reach a box.

A box is one agent. It belongs to one organization, and only members of that
organization can sign in to it.

## Install and run

Since 2026-12-18 every Metro agent runs on Metro's server in Geneva, one gVisor sandbox
each, made with `deploy/agent/agent.sh` ([deploy/infomaniak/README.md](deploy/infomaniak/README.md),
Agents). To run a daemon on a machine of your own you need Node 22 or newer,
[Bun](https://bun.sh) on PATH, and a reverse proxy that serves the daemon's port (8420
unless `--port` names another) at an https address. The proxy must set `x-forwarded-for`
or `x-forwarded-host` on every request, as Caddy does: the daemon refuses the agent key on
any request that carries one, so the key works only on the machine itself.

```sh
npm i -g @stage-labs/metro@beta     # the beta tag matters: `latest` is an old version
metro serve --public-url https://<address> --owner <organization id>
```

`--public-url` is required: it is the address the proxy serves, and the daemon names itself
with it. `--owner` takes the id of your organization on metro.box (`org_…`). It is needed on
the first start only; the daemon remembers it in `~/.metro/agents/.owner`.

On start the daemon:

- creates the box's agent if there is none yet,
- listens on every interface of the machine, and names itself with the `--public-url`
  address in upload links, attachment links and webhook and Threema callback urls,
- installs the SDKs of the channels the agent uses into `~/.metro/runtime`,
- sets up Claude Code: the `worker` subagent, privacy settings and metro hooks in
  `~/.claude/settings.json`,
- prints the link to open it on metro.box.

To keep it running across reboots and crashes, install it as a service (systemd on Linux,
launchd on macOS):

```sh
metro service install --public-url https://<address> --owner <organization id>
```

On a Linux server, run it as root with `--user metro` (the user `metro` must exist): Metro
then runs as its own user and Claude Code as the user `agent`. A Metro that runs as root
never starts Claude Code. On a machine that already has the service, `metro service install
--user metro` alone only updates the root side.

Then the page can stop, start, restart and update the daemon without a shell. An agent
sandbox on the Geneva server runs `metro service install` at its first boot
(`deploy/agent/metro-firstboot.sh`).

**If metro.box says Offline for an agent that runs on your own computer or network**, the
browser may be refusing metro.box your local network. Chrome (since version 142) and
Firefox count a private or loopback address as your local network, and metro.box needs your
browser's permission to reach it. Allow it when the browser asks ("look for and connect to
any device on your local network"), or, if you blocked it once, open the site settings of
https://metro.box (the icon left of the address) and set Local network access to Allow,
then reload. A box's own address still answers
`curl` from the same computer, since the permission is a browser rule. Nothing on the box can
lift it; in Chrome an admin can also set the policy `LocalNetworkAccessAllowedForUrls` to
`https://metro.box`.

## Claude Code on the box

The agent runs as one Agent SDK session: `metro agent` starts Claude Code through the
Claude Agent SDK, with the metro MCP server loaded and the agent's key. Messages from the
chat networks, voice calls and background workers share that one conversation; each chat
on metro.box is a session of its own (`metro chat`, [docs/CHATS.md](docs/CHATS.md)).
Inference goes through the daemon's `/gateway`, which relays every request to
https://gateway.metro.box, and the organization decides where requests go from there: its
**Gateway** page on metro.box holds the connections (a Claude subscription, an Anthropic API
key, Amazon Bedrock, OpenRouter, Routeway, Gemini through an unofficial sign-in, or Codex:
a ChatGPT plan, through OpenAI's Sign in with ChatGPT or the Codex app's code sign-in) and
the default model order. Every agent uses that order unless an admin gives it its own on
the agent's **Gateway** page. A Claude subscription is the long-lived token
`claude setup-token` prints: run it on your own computer with Claude Code installed and
paste the token on the Gateway page. The keys, tokens and sign-ins stay sealed on Metro's
servers: gateway.metro.box calls the provider, and a box gets only the model order, never
a credential. A model change applies at once, with no restart. With no model set up, the
session does not start.

You do not type it yourself. Once the box has an agent and a model it can use, the daemon
starts `metro agent` in a tmux session named `metro`, and starts it again when it exits,
resuming the same conversation. The Terminal on the agent's machine page opens that tmux
session. The Claude Code it runs is the one bundled with the Agent SDK, installed by
`metro agent` into `~/.metro/sdk-runner`; the box installs no Claude Code of its own.

The session follows [docs/SETUP.md](docs/SETUP.md): an orchestrator-only main thread, a
`worker` subagent, standing rules in the session's system prompt, and privacy settings.
The daemon and `metro agent` apply all of it; the guard is a hook the daemon writes into
`~/.claude/settings.json`.

## CLI commands

| Command | What it does |
| --- | --- |
| `metro serve [--port <n>] [--owner <organization id>]` | Run the daemon in the foreground. |
| `metro service install [--port <n>] [--owner <organization id>] [--user metro]` | Run `metro serve` as a service. `metro service uninstall` and `metro service status` too. |
| `metro stop` | Stop metro on this machine. |
| `metro tail [agent-id]` | Follow this machine's inbound events, one JSON line each. |
| `metro whoami` | Print the agent this machine runs. |
| `metro agent` | Run the agent's Agent SDK session. The daemon starts it in tmux session `metro`. |
| `metro chat` | Answer one metro.box chat message in that chat's own session. The daemon starts it. |
| `metro task submit\|status\|finish` | Queue work for the agent without starting a session, or read its state. |
| `metro memory` | Run the memory routine once. The routine named Memory on metro.box (Scheduled) runs it for you; the box has no job of its own for it. |
| `metro update` | Update to the newest published version. `--check` only reports. |
| `metro version` | Print the CLI's version. |

Environment: `METRO_WEBHOOK_PORT` (the daemon's port, default 8420), `METRO_AGENTS_DIR`
(default `~/.metro/agents`), `METRO_AGENT_KEY` (the key `metro tail` presents), and
`METRO_RUNTIME_DIR` (run the daemon from another directory).

The CLI only ever talks to the daemon on the same machine. There is no sign-in on the
command line.

## Connectors

A connector is a remote MCP server (Linear, Notion, Microsoft 365, and so on) that agents
can use. Connectors belong to the organization: admins add them on the organization's
**Connectors** page (`https://metro.box/#/<organization>/organization/connectors`), sign
in or enter a key, assign them to agents, and set their permissions for every agent or
just one. Members can see them but not change them. An agent's own **Connectors** page
lists what is assigned to it.

Each agent must be enrolled in its organization. The page does it by itself, the first
time an organization admin opens one of the agent's pages. The agent then reaches its
assigned connectors through two tools of the metro MCP server: `tool_search` finds a tool and
`tool_call` runs it. The daemon forwards both to https://mcp.metro.box with the agent's
token, which stays in Metro's folder. Every call runs from mcp.metro.box with the organization's and the agent's permissions, so no connector
credential reaches the box, Claude Code's config, the browser or the agent. A change on the
Connectors page reaches the agent at its next call. See
[docs/MCP-SERVER.md](docs/MCP-SERVER.md).

api.metro.box verifies servers and handles OAuth itself. Its outbound connections use
HTTPS, reject redirects and private addresses, and connect only to the DNS addresses it
checked. OAuth returns to `https://api.metro.box/api/connectors/callback`, then hands the
page a one-use code. Secrets and the full connection URL are sealed in Postgres with
`METRO_CONNECTORS_KEY` and never returned to the page; only the server origin is shown,
since paths and query strings can contain credentials. For Microsoft 365, see
[docs/MICROSOFT-365.md](docs/MICROSOFT-365.md).

`METRO_CONNECTORS_KEY` is set once. It is one line of each service's env file in
`/etc/metro` on the server (`api.env`, `mcp.env` and `gateway.env`, the same value in all
three, see [deploy/infomaniak/README.md](deploy/infomaniak/README.md)). For a first setup
only, generate it on your own computer and save a private backup, without printing it or
placing it in the command arguments:

```sh
(umask 077; set -C; key="$(openssl rand -base64 32)" && printf 'METRO_CONNECTORS_KEY=%s\n' "$key" > "$HOME/metro-connectors-key.env")
```

Copy that line into the three env files. Then keep the file in a safe place, or copy its
value into your password manager and remove the file. **Never generate a new key once one
is set:** changing it makes everything sealed with it unreadable, every saved connector
and model secret first.

## Skills

Skills belong to the organization (`docs/ORG-SKILLS.md`). An organization admin creates and
edits them in the **Skills** section of metro.box, or syncs them there from a private GitHub
repository, and gives each skill to the agents that need it. For GitHub, use a fine-grained
token restricted to that repository with **Contents: read-only** and an expiry; api.metro.box
keeps it sealed, and no box holds it. Every skill, its files and its revisions live in
api.metro.box's Postgres.

An agent loads a skill only when it needs it, with the `skill` tool of the metro MCP server
(and `skill_file` for a skill's other files). The daemon forwards both to
https://mcp.metro.box, which reads the skill from Postgres on every call and counts each
load ([docs/SKILLS-OVER-MCP.md](docs/SKILLS-OVER-MCP.md)). No skill is copied to a box, and
Claude Code's own skills are switched off, so a folder in `~/.claude/skills` is ignored. An
agent can save a skill of its own with `skill_save`. Metro's own `stage` and `memory` skills
are built in and served the same way. Repository writers and skill editors control agent
instructions, and an agent can run a skill's scripts under its normal permissions, so connect
only a trusted repository.

## Export and import

The agent's Settings page can **Export** the agent to a `.metro` file on your disk, sealed
with a passphrase you choose. You pick what goes in: channels, skills, memory and
sessions. The model setup belongs to the organization, so it is not in the file. **Import**
on another agent opens the file with the same passphrase and adds what is missing, or
overwrites what matches. The file is sealed and opened in your browser, and Metro keeps no
copy of it.

## Monitor transport

The **Channel** above is the primary transport. The **Monitor** is a second, live-only
transport on the same port for tools that only want to watch Metro over plain HTTP: `GET
/api/tail` is an SSE stream of live bus events from the moment of connection (25s keepalive,
no replay), with the same credential and the same scope as `/mcp`. `metro tail` uses it.
While the daemon holds no agent key at all, the whole `/api/*` surface stays disabled (404).
Sending goes through MCP only.

```sh
curl -N -H "Authorization: Bearer $METRO_AGENT_KEY" http://127.0.0.1:8420/api/tail
```

## Monorepo layout

Bun workspaces (`bun@1.4.0`) with turborepo.

```
apps/
  api/        @metro-labs/api         api.metro.box: sign-in, organizations, agent list;
                                      it owns the Postgres schema and its migrations
  mcp/        @metro-labs/mcp         mcp.metro.box: the MCP endpoint for connectors, skills and memory
  gateway/    @metro-labs/gateway     gateway.metro.box: the model router
  daemon/     @metro-labs/daemon      what `metro serve` runs on a box
  app/        @metro-labs/app         metro.box and the phone app (Expo, React Native,
                                      react-native-web, @stage-labs/kit)
  bundler/    @metro-labs/bundler     bundler.metro.box: branch previews for the phone dev client
packages/
  core/       @metro-labs/core        the kernel every process shares; the only workspace
                                      package a station may import
  http/       @metro-labs/http        how a metro server authenticates and answers a request
  connectors/ @metro-labs/connectors  the connector runtime and the tables api, mcp and gateway share
  inference/  @metro-labs/inference   the model router's code, run by apps/gateway
  client/     @metro-labs/client      the app's logic without React
  sdk-runner/ @metro-labs/sdk-runner  the Agent SDK runner that `metro agent` starts
  cli/        @stage-labs/metro       the CLI, the only published package, with the Claude Code
                                      hooks (hooks/) and Metro's own rules and skills (skills/)
  xmtp/ telegram-bot/ telegram/ discord-bot/ whatsapp/ threema/ webhook/
              one package per chat network
deploy/       infomaniak/ (the three services on the server), agent/ (one agent's server as a container)
docs/         design notes and plans; docs/rules/ holds the rules of each area
```

Each package has its own README: [apps/daemon](apps/daemon/README.md),
[apps/app](apps/app/README.md), [deploy/infomaniak](deploy/infomaniak/README.md), and one
per chat network under `packages/`.

## Development

```sh
bun install
bun apps/daemon/src/server.ts          # a daemon on http://127.0.0.1:8420
bun --filter @metro-labs/api start     # api.metro.box locally; needs DATABASE_URL
cd apps/app && bun run web             # the app on http://localhost:8081
```

The gate. All of it must pass before a pull request:

```sh
bun run build && bun run typecheck && bun run lint && bun run knip && bun run madge && bun run test
```

Always commit `bun.lock`: CI and Docker install with `--frozen-lockfile`.

## Deploy

- **apps/api, apps/mcp and apps/gateway** run on one Infomaniak server in Geneva since
  2026-12-17, served as api.metro.box, mcp.metro.box and gateway.metro.box. Merging to
  `main` deploys them: the `Images for Infomaniak` workflow
  (`.github/workflows/infomaniak.yml`) builds the images and pushes them to GHCR, and
  within a minute the server's `metro-update.timer` takes the new commit and runs
  `deploy.sh`. It runs the database migrations first, in a one-off container
  (`bun --filter @metro-labs/api db:migrate`); a failed migration stops the deploy and
  the containers before it keep serving. Then it starts api in its free slot and replaces
  each copy of mcp and gateway in turn. Secrets are one env file per service in
  `/etc/metro` on the server: `DATABASE_URL`, `METRO_CONNECTORS_KEY`,
  `METRO_AUTH_SIGNING_KEY`, the Google and Microsoft OAuth clients and `OPERATOR_USER_ID`
  ([docs/OWN-ACCOUNTS.md](docs/OWN-ACCOUNTS.md)). See
  [docs/INFOMANIAK.md](docs/INFOMANIAK.md) and
  [deploy/infomaniak/README.md](deploy/infomaniak/README.md).
- **Fly is the way back until 2026-12-24**, not the deploy. Until 2026-12-17 the three
  services were the Fly apps `metro`, `metro-mcp` and `metro-gateway`. They are scaled to
  zero, Fly's GitHub deploys of `metro` are off, and the `mcp.yml` and `gateway.yml`
  workflows deploy to Fly only by hand. Going back is the old DNS records and the apps
  scaled up again (api 1, mcp 2, gateway 2): step 6 of
  [docs/INFOMANIAK.md](docs/INFOMANIAK.md). The `fly.toml` files stay until then.
- **apps/app** is deployed to https://metro.box on Netlify (the Expo web export, set by
  the root `netlify.toml`). Every pull request gets a deploy preview. There are two phone
  apps: Metro, a release build that follows `main`, and Metro Dev, the dev client that
  opens branch previews. `App dev client APK` builds both APKs when the native runtime
  changes, and `App preview` publishes every push as an EAS Update for that branch.
- **apps/bundler** serves https://bundler.metro.box/main and `/<branch>` for the dev
  client. It proxies the branch's EAS Update with the phone's Expo platform and runtime
  headers. Browsers get an Open in dev client button and a QR code. No dev server runs.
  The `Deploy bundler` workflow deploys the `metro-bundler` Cloudflare Worker from main
  when its code or launcher changes, or through Run workflow after the first setup.
  Add the repository secret `CLOUDFLARE_API_TOKEN`, scoped to the metro.box account and
  zone with Workers Scripts Edit, Zone Read and DNS Read. The
  workflow discovers the account from that zone and refuses conflicting DNS records
  or custom domains. The Worker's Custom Domain creates its DNS record and certificate.
  Expo updates and the installed APK runtime are unchanged. Verify DNS, TLS and a
  manifest with the installed APK's runtime after deployment.
- **The CLI** (`@stage-labs/metro`) is published by hand with the "Publish
  @stage-labs/metro" workflow in the GitHub Actions tab. It always publishes under the
  `beta` tag. Boxes pick it up with `metro update` or the Update button on the page.

### Dropping a table or a column

Drop in two deploys: the first removes every reader and writer and keeps the data; the
second, once every container of api, mcp and gateway runs the first, adds a journaled
migration that drops it. A deploy applies migrations before the old containers stop, so a
single deploy can fail a write that an old container still makes. After the drop, never roll back to code that used
it. Connector Activity (`connector_events`), `connector_migrations` and
`connector_agents.migration_operation` went this way in `0010` (2026-10-14).

## License

MIT, except the Calibre font files in `apps/app/assets/fonts/`, which are licensed
separately.
