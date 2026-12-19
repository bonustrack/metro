# CLAUDE.md

The story behind these rules, with dates and incidents, is in `docs/HISTORY.md`. Search it before changing a load-bearing behaviour. Design notes: `docs/SETUP.md`, `docs/ISSUING-SERVERS.md`, `docs/MICROSOFT-365.md`, `docs/PHONE-NOTIFICATIONS.md`.

**Area rules live in `docs/rules/`** (`APP.md`, `MODELS.md`, `STATIONS.md`, `BOX-USERS.md`, `SDK-RUNNER.md`, `TOOL-POLICIES.md`, `VOICE.md`, `HTTP-API.md`, `DATABASE.md`, `CONNECTORS.md`, and `REMOVED.md`, the list of what must not come back). They bind exactly like this file, which keeps only the essentials of those areas: read the area's file before changing anything in it.

## What Metro is

A relay between chat networks (XMTP, Telegram, Discord, WhatsApp, Threema) and Claude Code, run on the user's own machine ("box") by `metro serve`. One daemon serves MCP over HTTP, a model gateway and an admin API, and supervises one subprocess ("train") per station.

Inbound: network message, station, in-process bus, MCP channel notification. Outbound: agent tool call, station verb, network. `api.metro.box` (`apps/api`, the Infomaniak server in Geneva) runs no station: sign-in, the agent list, the organization's model setup (see Organization models), `/health`. `mcp.metro.box` (`apps/mcp`, Geneva) is the one MCP endpoint every agent uses for its organization connectors (see mcp.metro.box below). The app (`apps/app`: `https://metro.box` on Netlify, and the same code on phones) manages one box at a time. **Every daemon is local. There is no hosted mode.**

**One box is one agent.** The daemon creates `~/.metro/agents/agent.json` (`{version: 1, id, name?, key, stations[]}`; an old file's `owner` and `connectors` keys are ignored and dropped at the next save) at first boot. A second agent, or an import of another agent id, is 409. The name a person sees is the box's row on metro.box.

**An agent may have no server** (2026-10-23, see Access keys and agents without a server): an agent row of kind `remote` has no box, no daemon and no host. It exists only to give a person's own Claude Code, or any MCP client, the organization's connectors through mcp.metro.box with an access key; any agent, with a server or not, can have access keys. Everything said here about a box, a daemon or a station is about agents of kind `box`.

**Vocabulary:** the page says "channel"; code, files, wire and this document say `station`. Do not rename `station` identifiers, JSON keys or `metro://<station>/…` lines without a migration: they are on-disk and wire contracts.

## Monorepo layout

Bun workspaces, `bun@1.4.0` minimum (Bun 1.3.9 leaks the upstream socket of an aborted relayed stream). The workflows' install step (`.github/actions/bun-install`) and the Dockerfile pin the same version.

- `packages/core` (`@metro-labs/core`): the kernel every process shares (`log`, `events`, `ids`, `protocol`, `lines`, `stations/*`, `connector-keys`, …). **It imports nothing from the workspace, has no HTTP and no policy, and is the only workspace package a station may import.** Import it through its exports map (`@metro-labs/core/log`, `/events`, `/stations/types`, …).
- `packages/http` (`@metro-labs/http`): request auth and answers (`cors`, `api-http`, `api-error`, `user-token`, `return-to`, `mode-api`), `antigravity` (the Gemini client identity), and `agent-signature`, the one signer and checker of an agent's requests to api.metro.box and mcp.metro.box (see Organization connectors), plus the connector helpers `apps/api` and `apps/mcp` share (`connector-policy`, whose `decideTool` decides the daemon's channel rules too, `connector-url`, `connector-mcp`, `connector-oauth`, …), and what channel and connector approvals share: `args-digest` (the canonical JSON and SHA-256 of a call's arguments) and `approval-rules` (the id pattern, the 24 hours, the 10 minutes, the 50 waiting, the `approval` schema property). Imports only `core`. It exists so heavy crypto and HTTP deps never reach a station process. `stringOf` (next to `bodyField` in `api-http`) is the one string-or-empty reader for the daemon; do not add a local copy.
- `packages/connectors` (`@metro-labs/connectors`): the organization connector runtime that `apps/api` and `apps/mcp` share: sealed secrets (`secrets`, `model`), OAuth refresh with imported grants and their uncertainty records (`refresh`, `imported-refresh`), the credential revision and policy layers (`revision`), the safe egress (`egress`), tool listing and its redaction (`catalogue`, `catalogue-auth`), the connector, assignment, agent key, access key (`db/agent-tokens`), nonce, approval (`db/mcp-approvals`) and call tables with their store functions (`db/*`), agent request authentication (`agent-auth`), the phone notification outbox (`db/push-outbox`), and the skill tables, reads, uses and shared writes (`db/skill*`, `skill-save`). It imports only `core` and `http`, has no HTTP routing, and never reaches the daemon or a station.
- `packages/inference` (`@metro-labs/inference`): the model router (providers, backups and holds, effort, tool search fitting, usage), moved out of the daemon on 2026-10-26 so gateway.metro.box can run it too (`docs/GATEWAY-SERVER.md`). It imports only `core` and `http`. Since beta.324 only gateway.metro.box (`apps/gateway`) runs the router; the box relays (`gateway/relay.ts`) and uses only `forward` for that. The router's tests live in `packages/inference/test` (with `model-fixture.ts`, which a few daemon tests import by path). It is staged into the box runtime with `core` and `http` (`stage-runtime.mjs`). Below, `gateway/<file>` means `packages/inference/src/<file>` for the router files; the box's own model files (`org-models`, `effective`, `model-api`, `model-leftovers`, `relay`) stay in `apps/daemon/src/gateway/`.
- `apps/api` (`@metro-labs/api`, api.metro.box): sign-in with Google and Microsoft, organizations and members, the agent list, the operator pages, `/health`. The Postgres schema file and every migration live here (`apps/mcp` uses the same database). No station, no MCP, no gateway.
- `apps/gateway` (`@metro-labs/gateway`, gateway.metro.box): the model router every agent and access key will go through (`docs/GATEWAY-SERVER.md`); see gateway.metro.box below.
- `apps/mcp` (`@metro-labs/mcp`, mcp.metro.box): the one MCP endpoint for organization connectors (`tool_search`, `tool_call`), which every agent reaches through its daemon's `metro` server, and the approvals its daemon relays. Design: `docs/MCP-SERVER.md`; see mcp.metro.box below.
- `apps/daemon` (`@metro-labs/daemon`, what `metro serve` runs), one folder per domain:
  - `boot/` (boot, crash guard, paths, local owner), `routes/` (the HTTP server and mount order, `local-mode` which wires every API's deps, `bearer`, `threema-callback`).
  - `agents/` (agent file, key map, scope, accounts API, bundle), `stations/` (registry, attach, materialize, supervisor, train calls, runtime deps), `connectors/` (enrollment, the agent key, the signed api.metro.box client), `mcp-server/` (the client of mcp.metro.box: the MCP token, the approval relay, the approvals already posted in chat, and the `tool_search`/`tool_call` forwarding).
  - `mcp/` (MCP server at `/` and `/mcp`), `channels/` (bus events to `notifications/claude/channel`), `gateway/` (the box's model setup, the Model API and the wiring of `packages/inference` at `/gateway`), `monitor/` (`/api/tail`).
  - `claude/` (settings, setup and hooks, session watcher), `agent-memory/` (the memory set-up and hold, see `docs/MEMORY-OVER-MCP.md`), `terminal/`, `files/` (attachments, uploads), `server/` (control, machine, update, owner), `voice/` (live Stage calls, see Voice calls).
- `apps/app` (`@metro-labs/app`): metro.box and the phone app, one Expo app (Expo Router, React Native, react-native-web, `@stage-labs/kit`), like Stage's `apps/stage`. Web is the Expo web export on Netlify; Android and iOS run the same code in a dev client. Platform files (`*.web.tsx`) only where the web and the phone must differ.
- `apps/bundler` (`@metro-labs/bundler`, bundler.metro.box): a Cloudflare Worker, copied from Stage's `bundler.stage.box`, that hands each dev client its branch's latest EAS Update (`/` is `main`) and sends a browser to `/preview-launcher.html`. Deployed by Cloudflare Workers Builds (Worker `metro-bundler`). Details: `docs/rules/APP.md`, The bundler.
- `packages/client` (`@metro-labs/client`): the app's logic without React: the api.metro.box and box API clients, sign-in, the route grammar, the `.metro` export format. Storage, the address and the api base are seams set by the app (`platform.ts`, `configurePlatform`).
- Stations: `packages/{xmtp,telegram-bot,telegram,discord-bot,whatsapp,threema,webhook}`. Each exports `.` (`src/station.ts`) and `./train` (`src/index.ts`).
- `packages/cli`: `@stage-labs/metro`, the CLI. It also ships, as plain files, the Claude Code hooks (`hooks/`) and `skills/METRO.md`, the fallback copy of the rules; see Claude Code hooks and the connector tools.
- `packages/sdk-runner` (`@metro-labs/sdk-runner`): the Agent SDK runner that `metro agent` starts, the only way the agent runs (see The Agent SDK runner). It imports only `core`, and it is staged into the CLI's `runtime/sdk-runner`, never into Metro's store, because it runs as the agent.

**Import law** (convention, reviewed by hand; `bun run madge` only fails on circular imports, it does not check domains):
- A domain imports `core`, `http` and other domains only at named seams: `agents/scope`, `stations/registry`, `stations/train-call`, `files/attach-serve`.
- `agents/` and `stations/` never import `mcp/`. Their deps are injected from `boot.ts`.
- Nothing imports `routes/` except `boot/`. Known exceptions today: `stations/materialize.ts` and `stations/supervisor.ts` import `trainsDir` from `boot/paths`, and `mcp/index.ts` imports from `routes/http`.
- `mcp/` imports `channels/`, never the reverse.

**Station naming:** `telegram` is the user-account station (MTProto), `telegram-bot` is the Bot API one. Lines, account files (`telegram-bot-accounts.json`) and env vars (`TELEGRAM_BOT_*`, `TELEGRAM_*`, `DISCORD_BOT_*`) follow these names. There is no LINE station; a leftover `line` account crashes `materialize.ts`. **There are no `gmail` and `outlook` stations since 2026-11-14** (mail is an organization connector with events): boot drops a leftover `gmail` or `outlook` account and its files (`removeMailLeftovers` in `boot/mail-leftovers.ts`), and the agent file parser and the bundle restore skip one (`RETIRED_STATIONS` in `@metro-labs/core/station-names`).

## The CLI and publishing

- **`@stage-labs/metro` (`packages/cli`) is the only published package.** Everything else is `private: true`.
- It ships `dist`, the staged `runtime`, `hooks` and `skills/METRO.md` (its `files`), `bin.metro` is `dist/cli.js`, `engines.node >= 22`. **It uses no Bun API and its shebang is `node`.** Do not import `Bun.*` there. It has no `dependencies`.
- **Publish only as a prerelease on the `beta` dist-tag.** A `latest` publish would roll out to every box. `publishConfig.tag` is `beta`, and the workflow still passes `--tag beta` explicitly.
- Publishing is the manual `Publish @stage-labs/metro` workflow (`.github/workflows/publish-cli.yml`, `dry_run` input). It builds first, since `dist` is gitignored and a bare `npm publish` ships an empty package. **It publishes through npm trusted publishing, with no npm token** (2026-12-18): npmjs.com trusts `publish-cli.yml` of `bonustrack/metro` through GitHub's OIDC token (npm 11.5.1 or later, `id-token: write`). A write token lives 90 days at most, and `NPM_TOKEN` died that way on 2026-09-18 and 2026-12-18. Run it from `main` only: the root helper refuses a provenance signed for another ref.
- **`metro update` picks the highest version across all dist-tags, never `latest`** (`latest` is stuck at `beta.0`, so trusting it would downgrade). `newestOf` and `isNewer` are pinned in `test/version.test.ts`.
- Commands: `serve`, `service install|uninstall|status|root-upgrade`, `stop`, `tail [agent-id]`, `whoami`, `agent [--prepare]`, `chat` (one metro.box chat reply, started by the daemon), `task submit|status|finish`, `memory`, `update [--check]`, `version`. The CLI talks only to the daemon on this machine. There is no `metro claude` and no `metro voice` (2026-10-15).
- **`metro serve`** runs the daemon from a per-user runtime store (`~/.metro/runtime`) through a one-line shim, so a moved daemon package never strands a box, and only from the staged runtime. **It refuses to start without `--public-url <https address>`**, the address the reverse proxy in front of it serves (the Geneva server's Caddy, see Deploy and operations); Metro uses no Tailscale since 2026-12-18. `--owner` (an organization id) is needed until `<agents dir>/.owner` exists. **A wallet `--owner` is accepted and ignored, never refused**: old units still carry one, and a refusal would crash-loop them. `metro service install --public-url <address> --user metro` is how a box is installed (a sandbox's first boot runs it); on a box that already has the unit, `--user metro` alone only updates the root side. Details: `docs/rules/BOX-USERS.md`, `metro serve` and the runtime store.
- Daemon exit 75 means respawn (Update, Restart). Exit 76 means park (Stop): the parent holds the port with a stub answering `/api/mode` with `stopped: true` and `POST /api/start`.
- **The runtime store installs only the vendor SDKs of the stations in use.** `prepareRuntime` copies the staged sources and runs `bun install` only when the generated `package.json` changed. A station attached later installs its SDK from the daemon side (`stations/runtime-deps.ts`). Both writers produce byte-identical `package.json` files; keep them so.
- **The sync code that runs is the long-lived PARENT's, not the new package's.** A box whose `metro serve` started on an old CLI keeps old sync logic through every update until `systemctl restart metro`. The page's Restart only restarts the child.
- **`headlessEnv` in the CLI is the launch environment of `metro agent` and `metro memory`.** When the daemon is serving, it sets `ANTHROPIC_BASE_URL` to the gateway and `ANTHROPIC_CUSTOM_HEADERS=x-metro-key: <key>`. **It never sets `ANTHROPIC_AUTH_TOKEN` while Claude Code has its own login**, because a credential variable replaces the claude.ai login. It also sets these defaults (a value already set wins): MCP tool search on for every route; through the gateway, a one hour prompt cache and Claude Code's gateway hint headers; no prompt for a shell `-c` script that runs `rm` (**only the launch environment can set that one**); MCP descriptions up to 10,000 characters; an auto-compact window of `200000` (**write it as a plain number**: Claude Code read `200k` as 200); and the shorter system prompt on every model. Each variable, its reason and its measurements: `docs/rules/SDK-RUNNER.md`, The launch environment.
- `metro tail` prints only event JSON on stdout (status lines go to stderr) because Monitor treats each stdout line as an event.

## Claude Code hooks and the connector tools (no plugin since 2026-10-14)

- **There is no Claude Code plugin, and no native skill** (2026-12-05): the hooks are plain-Node `.mjs` files in the CLI package, no build, no deps. `hooks/guard.mjs` is a PreToolUse guard (orchestrator-only main thread; an unparsable payload is denied; no tool policy since 2026-11-10), and `hooks/session-start.mjs` injects the rules only into a session that is not the runner's, a chat's or the memory routine's. `packages/cli/skills/` holds the one copy of Metro's own texts (`METRO.md`, `STAGE.md`, `MEMORY.md`), which mcp.metro.box ships and serves. **The rules text mcp.metro.box serves must only name tools every live box has**: it ships before boxes update.
- **The daemon writes the hooks into the agent's `~/.claude/settings.json`** (`claude/hooks.ts`): it replaces only Metro's own entries, never touches the owner's other hooks, and leaves alone a `hooks` value Claude Code cannot read.
- **One MCP server, `metro`: connectors are two of its tools, `tool_search` and `tool_call`** (owner's call, 2026-10-14). The daemon forwards each call to mcp.metro.box with the MCP token and passes the result back as it is; both are `UNGATED`, since mcp.metro.box enforces connector permissions itself. It also forwards up to 8 tools mcp.metro.box marks (`memory` first: **the box keeps no memory copy**). Nothing logs arguments, results or the token.
- **The memory routine runs with `METRO_SESSION=memory`**: `guard.mjs` exits at once and `session-start.mjs` injects nothing there.
- Hook details, the forwarding errors, the tool description refresh and the notes about updates: `docs/rules/SDK-RUNNER.md`, Claude Code hooks, and `docs/rules/CONNECTORS.md`, The connector tools on the box.

## The gate and tests

- `bun install`. CI and Docker use `--frozen-lockfile`: **commit `bun.lock` after any dependency change.**
- **Before any PR: `bun run build && bun run typecheck && bun run lint && bun run knip && bun run madge && bun run test`, all green.** Test the gate's exit code before committing or pushing.
- Local run: `bun apps/daemon/src/server.ts`. Prod runs TS from source; only the CLI and the app have a build (`dist/`, the web export).
- Tests set `DYLD_FALLBACK_LIBRARY_PATH=/usr/lib` (xmtp bindings on darwin) and `METRO_STATE_DIR="$(mktemp -d …)"`. Run the whole suite; never assert an exact test count.
- **Tests that boot an HTTP server pick a port in 10000 to 29999**, below Linux's ephemeral range. Port 0 cannot be requested (`webhookPort()` treats 0 as unset).
- **Every test that materializes trains must point `METRO_TRAINS_DIR` at a temp dir in `beforeEach`**, or it writes stubs into the checkout. The default `trainsDir()` is `apps/daemon/trains` (gitignored), never `~/.metro/trains`.
- turbo `test` depends on `^build`, so a core edit reruns station tests.
- **`bun run compat` (`scripts/compat.sh`) runs the current page's API calls (`scripts/compat/probe.ts`) against the daemon on the `beta` dist-tag** (`COMPAT_REF` picks another commit): it checks out the commit that set that version into a temp worktree and boots it isolated (`env -i`, temp HOME and dirs, a fake Metro token issuer at `METRO_AUTH_BASE`, a fake MCP server), and fails on any call the old daemon rejects. The `Compat` workflow runs it on every push and PR, outside the gate. Add a new page call to the probe.
- **Remove agent worktrees under `.claude/worktrees/` once merged** (`git worktree remove`).
- **`bun run lint` is `stage lint`: `oxlint --type-aware` with the root `.oxlintrc.json`** (since `@stage-labs/config` 0.1.0-beta.3, which dropped the ESLint presets). The file carries the old ESLint rules, as Stage does, plus the two Metro rules below (`void p`, inline styles). `eslint` stays installed only for the config's `core` oxlint plugin.

## Coding conventions (hard, enforced by `@stage-labs/config`)

- **No comments in source. None.**
- **No escape hatches:** no `oxlint-disable` or `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, or `any` casts to dodge types.
- **No floating promises, and `void p` is a lint error** (`ignoreVoid: false`). Every promise is awaited or ends in a `.catch()` that logs.
- `max-lines` (400) and function-length caps: split files instead of suppressing.
- Strict TS, ESM, import specifiers carry explicit `.js`.
- Throw real errors; surface with `errMsg` and `TrainError`. Never swallow.
- Log through the shared `log`, never `console`.
- **Inline style object literals in JSX are a lint error.** Use kit `Row`/`Column` props, or a named constant (`SHRINK`, `GROW` in `lib/style.ts`).
- Style for prose and commit messages: conventional commits (`type(scope): subject`), no em dashes, plain English.

## Architecture invariants

### Bus, stations, trains

- **The bus is an in-memory ring (`BUS_BUFFER_MAX` 500), not a journal. Do not add an on-disk journal or history.** `channels/relay.ts` replays missed events on rebind, best effort.
- Stations are wired through `stations/registry.ts`; core dispatches over station defs. No per-network branching in core. Capabilities are declared on the `Station` (`hasAccounts`, `hasTrain`, `profileFields`, `readsProfiles`, `resolvesSenders`, `claimsName`, `attachmentMode`, `readFilters`, `sendsFrames`, `reportsStatus`, `pairAgain`, `forwardsUpdates`) and read, never branched on by name.
- **A station that `reportsStatus` answers each account's live state on its `accounts` row** (`connected`, `connecting`, `logged_out`, `disconnected`). The daemon waits 5 s at most for it and never caches it, so the page shows Unknown, never an old value.
- **A station that declares `pairAgain: {identity}` can link the same account again** (WhatsApp: the same `phone`). The completion replaces only that account's config; another identity is a 400 and nothing is written.
- **A station that keeps secrets of its own on disk declares `forget` and `forgetExcept`**: a detach removes that account's files, and boot removes those of accounts the agent no longer has. **XMTP's db3 is deliberately left alone**: deleting it would spend one of the ten installations if the same key were attached again.
- `hasAccounts` and `hasTrain` are independent. `webhook` is `true`/`false`: no train, accounts read in-core, and `list_members` refuses it.
- A train call line longer than `STDOUT_LINE_MAX` (4 MiB) is dropped by `drainLines`. That is why no base64 ever crosses the train pipe: inline data lands in a temp file first.
- **A train's `console` is quiet** (`quietConsole`): what a library prints goes to stderr as one short line, never to stdout, which is the protocol, and a stdout line that is not JSON is logged by its length only (2026-11-16: libsignal dumps put Signal chain keys in a journal).
- `materializeFrom` prunes stale stubs at first boot too, since the supervisor spawns every `*.ts` in the trains dir. A stub is rewritten only when its content changes.
- **A disabled account (`stations[].enabled: false`, the page's Receive messages Off) only stops inbound.** Its train keeps running and every tool still works; its events are dropped before the bus, never replayed, and no permission prompt is posted to it. Toggling only reloads the maps.
- **Allowlist entries** match the last segment of the sender line, case-insensitive. **An entry starting with `@` is a domain** (`@anderra.ch`): it matches only an email sender id at exactly that domain, never a subdomain. `*` or an empty list means anyone. **The rules are one copy, `@metro-labs/http/sender-list`**, shared with mcp.metro.box's connector events; do not add a second.
- **A station may report `sender_verified` on an inbound event.** With an allowlist other than `*`, a listed sender whose event says `false` is dropped; with `*` the event is delivered with `sender_verified="false"`, which the agent is told to distrust.
- Each rule above in full (files, functions, timings, tests): `docs/rules/STATIONS.md`, Bus and trains.

### Never fatal

- **Nothing in the relay path may kill the daemon.** A notification failing because a client left is normal.
- Three layers, keep all: the fallback timer `.catch()`es and logs; `ChannelRelay.enqueue` ends its chain with a `.catch()`; `boot/crash-guard.ts` installs `unhandledRejection` and `uncaughtException` as the first statement of `boot.ts`.
- Before `markDaemonReady()` a crash exits 1 (visible crash loop); after it, errors are logged and counted.
- The fatal path writes with `writeSync(2, …)` (`logFatalSync`), because pino's async destination is truncated by `process.exit`.
- Keepalive `res.write`s are guarded and close the stream on failure.
- Pinned by `test/never-fatal-notify.test.ts` and `test/crash-guard.test.ts`.

### Identity, sessions, scope

- **The agent key is the only credential for `/mcp`, the gateway, uploads and `/api/tail`.** `authenticate()` checks the key map only (`agents/keys.ts`, SHA-256 of the key to agent id, no plaintext). A daemon with no key is closed, not open.
- **The agent key never leaves the box and no API returns it to the page.** `GET /api/agents` and the bundle carry no key; a restore keeps the key on disk. The key is needed because every internet request reaches the daemon through the server's Caddy, so where a request comes from proves nothing.
- **The agent key works only on the box itself** (2026-10-01, #112 audit): a request that came through the public address carries `x-forwarded-for` and `x-forwarded-host` (the Geneva server's Caddy sets both on every request it proxies; `PROXY_HEADERS` also keeps `tailscale-funnel-request`, which Tailscale Funnel set until 2026-12-18), and `cameThroughProxy` in `@metro-labs/http/api-http` makes `authenticate()` (MCP, `/api/tail`, uploads, `/attach`) and the gateway refuse the key then. So a key the agent copies off the box opens nothing; upload tickets and attachment grants still work through the public address.
- There is no key reset. Recovery: a new `key` in `agent.json`, then a restart.
- `allowedAgents()` is the one place turning an identity into a `Set`; it never returns `undefined`. The only identity is `{kind: 'agent', agentId}`.
- **Scope by agent id, never by name.** Names are not unique; a name comparison in an auth path is a cross-owner leak that is not a type error.
- **One MCP session per box, and it belongs to the runner** (`mcp/session-slot.ts`): an `initialize` from the runner (`clientInfo.name` `metro-sdk-runner`) opens a new one. **While the runner holds the slot, any other client gets a side session** (tools only, never the chat stream, never closes the agent's session; 8 at most, closed after 10 idle minutes). An unknown session id is adopted, never refused.
- **The replay ledger belongs to the slot, not the session**, so a message that arrived while the agent was away is delivered after a reconnect and after a full re-initialize.
- An adopted session is told the tool schema moved (on the GET stream or inside a `tools/call`); `tools/list` settles it silently, since notifying there loops.
- **A client that is neither streaming nor calling cannot be reached.** The runner reconnects its stream by itself, and the GET stream advertises `retry: 1000`, so a dropped stream is back in about a second. The slot, side sessions, reconnects and the live messages switch in full: `docs/rules/SDK-RUNNER.md`, The MCP session slot.

### One scope predicate for every egress (`agents/scope.ts`)

- `lineTargetDenied` resolves `args.line` and also any `args.account` override (stations resolve `account ?? line`). `stationFullyScoped` covers calls with no line.
- **`eventInScope` fails closed.** An account-station line whose account maps to no agent goes nowhere; an unparsable line reaches nobody. The one carve-out is by station: a station with no accounts (`metro://claude/…`) reaches every authenticated tail. Do not remove that carve-out.
- **A connector event line carries its agent**: `metro://connector/<agent id>/<connector id>` is in scope exactly when that agent id is, and any other line on the `connector` station reaches nobody (it must never fall into the no-accounts carve-out).
- **Four egresses share one case table** (`test/egress-scope-matrix.test.ts`): channel live, channel bus replay, SSE resumption, monitor tail. **Add any new egress to that table.**
- **SSE resumption re-checks every frame that names a line** (`replayEventsAfter` takes the reconnecting scope as a required option); a frame with no line (a response, a tool list notice) replays. Keep both this gate and the relay gate.
- The channel delivers only while a GET stream is attached. Otherwise the event is withheld, not dropped, and the bus ring replays it when a stream comes back.
- **Live messages can be switched off** (`liveEvents: false`, Settings' Pause messages, admin): the slot drops the bus subscription at once, holds back what is queued, and nothing held back or published while Off is ever replayed. Nothing else stops: the trains, the tools, `/api/tail` and permission prompts keep working (no chat link is posted while Off).
- `permission-relay.ts` re-checks the line with the session's scope before posting an approval link.

### Human in the loop

- **Approvals are answered only on metro.box, by any member of the organization** (Less, 2026-11-15; `docs/HISTORY.md`); a chat's approval only by its asker (`docs/rules/TOOL-POLICIES.md`). No chat answer counts. A chat message that looks like `yes <id>` or `no <id>` for a waiting approval gets one reply from Metro, `Approval <id> is answered on metro.box, not in chat: <link>` (`pointToApproval` in `mcp/session.ts`; never on a bus replay, never for an unverified sender), and still reaches the agent as an ordinary message. The 5-letter id stays (the SDK runner makes it, the link carries it).
- **Metro posts one short link in the chat the request belongs to** (`relayLine` in `mcp/permission-relay.ts`: the call's chat, else the session's last inbound line, which survives restarts in `last-chat.json`). Never a line outside scope, an account that does not receive, while messages are paused, or for an approval an access key asked (`origin: 'key'`: page only). **No argument, preview or description ever goes in chat**; the page shows them behind sign-in. **The agent never posts the link again.** The link is `https://metro.box/#/<org slug>/<agent slug>/approvals/<id>` (`approvalLink` in `@metro-labs/http/approval-rules`) for the `server` the box enrolled as, never the local agent id of `agent.json`.
- **There are no approvers** (2026-11-15): an `approvers` list an older version wrote is read past and dropped at the next save, never written. The message, the link's fallbacks and what was removed: `docs/rules/TOOL-POLICIES.md`, Approval links in chat.
- **The allowlist shows who each id is** (`GET …/accounts/<station>/<account>/profiles`): a name, handle, picture and chat link per listed id, from the station's `profile` action or a recent message. Details: `docs/rules/STATIONS.md`, Sender cards.
- **A channel approval the daemon holds, and an approval asked by mcp.metro.box, follow the same rules** (the chat it is posted in, the link, the page, the expiry); only where the answer goes differs (see Tool policies and approvals, and mcp.metro.box).
- A `msg` with blank text and no attachment is dropped by the relay.
- `addressed` (`direct`, `mention`, `reply`) is decided in core (`channels/addressed.ts`) from facts stations report (`is_private`, `mentions_self`, `reply_to_self`) plus the relay's memory of ids it sent (`SENT_IDS_MAX` 2000).

### Tool policies and approvals (`policy/`, `mcp/policy-gate.ts`, `mcp/channel-asks.ts`, `approvals/`)

**Full rules: `docs/rules/TOOL-POLICIES.md`. Read it before touching policies, approvals, the permission relay or the guard hook.** The essentials:

- **Every metro MCP tool declares `group: 'read' | 'write'`** (`destructive: true` for delete, remove and close); an undeclared tool counts as write. `mcp/tool-catalog.ts` is the one list, and `test/tool-groups.test.ts` fails on a tool with no group. **Never mark a metro tool `requiresUserInteraction`**: Claude Code never relays such a tool's prompt.
- **A channel account may carry `policy: {read?, write?, tools?: {<tool>: …}}` in `agent.json`** (`allow`, `ask`, `deny`; absent means allow). The parser is tolerant, the API strict (`normalizePolicy`). `PUT /api/agents/<id>/accounts/<station>/<account>/policy` reloads the maps only.
- **One rules engine, and only the daemon applies a channel rule** (Less, 2026-11-07; step 1 of `docs/CHANNELS-AS-CONNECTORS.md`). The rule shape and the decision are the connectors' (`decideTool` in `@metro-labs/http/connector-policy`). `runTool` refuses a name that is no metro tool first, then `policyGate`, right after the scope check, refuses a blocked call (`Blocked by the owner's policy for <station> (<tool>).`, no train call). **The rule is the rule of the account that acts**: with a `line`, always the line's account, plus an `account` the call names (the stricter wins); `account` must be text, anything else is refused before scope or rule (until 2026-11-10 an added `account` lifted a Block or an Ask). The guard hook knows no rule: `hooks/policy.mjs`, the `policy.json` snapshot and the grants are gone.
- **An Ask answers at once with an approval id, the connectors' `needs_approval` contract** (`askOwner` in `mcp/channel-asks.ts`, `AskLedger` in `approvals/ledger.ts`): nothing runs and nothing waits, Metro posts the link in chat, the page or the 24 hour expiry answers, a metro notice tells the agent, and the same call repeated with `approval: "<id>"` runs once, within 10 minutes of the answer. An approval is bound to the tool, the digest of the arguments (`@metro-labs/http/args-digest`), the channel account and the agent, and a speech send to its live call. The rule is decided again on every call: a rule that now blocks wins, and a rule that stops asking withdraws the question and the unused approval at once (the agent is told). **The owner can always see everything that will run**: the page's approval card lists every argument in full (`@metro-labs/core/approval-fields`); the chat gets only the link. 50 requests wait at most, all in memory: a daemon restart forgets them and says so when an old id comes back. `test/policy-matrix.test.ts` is the case table; `test/channel-asks.test.ts` and `test/channel-asks-rules.test.ts` drive it over HTTP.
- **Every gated metro tool's schema has an optional `approval`**, stripped in `runTool` before a train sees it; never on `UNGATED` (`list_accounts`, `create_upload`, `tool_search`, `tool_call`, `skill`, `skill_file`, forwarded tools).
- **A Claude Code prompt** (the auto mode classifier, a tool that is not metro's) **still reaches the owner through the channel permission relay** (`mcp/permission-relay.ts`), **and its answer never authorizes a metro call**. Its link goes to the chat the request belongs to, never to a line outside scope. A preview is the input as JSON (`previewInput`, `previewMatches` in `approvals/preview.ts`).
- **metro keeps everything that waits for the owner in memory** (`approvals/pending.ts`, 500 max): the page (`GET /api/approvals`, `POST /api/approvals/<id>`) or the 24 hour expiry (deny) settles one, an id belongs to whoever held it first, and a call settles Claude Code's own prompt (`settlePromptsFor`). `test/permission-relay.test.ts`, `test/approval-prompts.test.ts`.
- **Connector policies live only on mcp.metro.box.** `tool_search` and `tool_call` are in `UNGATED`, so no station policy applies to them, and the guard keeps `mcp__metro__tool_call` off the main thread.
- **`MCP_INSTRUCTIONS` (`mcp/instructions.ts`) must stay under 2,048 characters** (Claude Code cuts the rest); `test/permission-relay.test.ts` pins it. **A metro.box chat's session gets `CHAT_MCP_INSTRUCTIONS` instead** (2026-12-18, `side-sessions.ts`): no channel message reaches a chat, and its main thread may run connectors itself, so it gets only the tool, connector and approval rules (682 characters, not 1,953).
- **Approvals asked by mcp.metro.box are a third kind of pending prompt** (`origin: 'mcp-server'`, `mcp/server-approvals.ts`): same link in chat, named by the optional `connectorName` the relay sends (`McpApproval`; an older server or daemon ignores or lacks it), the answer goes to the server, never to Claude Code. An id already posted in chat is never posted again (`<agents dir>/mcp-approvals.json`). An approval with `origin: 'key'` (an access key made the call) is posted in no chat, not even on a line an older version recorded, and gets no notice in the session: it waits on the page only, which shows who asked (`requestedBy` on `GET /api/approvals`, an Asked by row on the approval page and Home's card).
- **An agent without a server has its Ask approvals answered on metro.box** (`/api/agents/<id>/approvals`), since it has no daemon.
- metro's first own approval flow (stored calls, `approvals.json`, the `approval_id` channel message) lived for an afternoon on 2026-09-24. Channel approvals keep an id, a digest and a state in memory only; do not bring back stored calls or `approvals.json`.

### Attachments and uploads

- **Inbound:** a station emits `attachmentSaved` or `attachmentFailed` (with `reason`), both through one correlator (`InboundRelay.mediaCtxFor`). A failure note has no url and no path.
- `saveStreamToCache` streams to `.part` with a running size check and renames on success.
- **The inbound cache (`attachDir()`) cleans itself** (`files/attach-reaper.ts`, started from boot beside the upload reaper: one sweep at start, then every 10 min, never fatal, logs counts at info). A file older than `METRO_ATTACH_TTL_DAYS` (default 7, by mtime) goes with its `.owner`/`.grant`; an orphan sidecar goes; a `.part` older than an hour goes (its sidecars are kept while a fresh `.part` exists); then the dir is capped at `METRO_ATTACH_MAX_MB` (default 2048), oldest first. A zero or bad value means the default, never "delete everything". **Only cache-shaped names are touched** (`resolveCachedAttachment`, the rule `/attach` serves by), so anything else in that dir is safe. The TTL is generous because a url handed to an agent may be fetched days later.
- **`/attach` is scoped by the owning agent.** The `?token=` is a per-attachment grant (`.grant` sidecar), never the agent key; access is that grant or a caller whose scope holds the owner. **Everything else is 401, including a cache-shaped name that does not exist; do not turn it into 404** (that would be an existence oracle). The only 404 is a name that is not cache-shaped.
- **Outbound sources: exactly one of `upload`, `data`, `url`, `path` per attachment.** Zero or two is an error. `path` is on the daemon host, `url` must be public, `data` is for tiny files.
- `MAX_INLINE_BYTES` (8 MiB) is set so it errors before `MCP_BODY_MAX` (32 MiB) answers a bare 413; raise both together. base64 is validated strictly. Inline and url bytes go into a per-attachment `mkdtemp`, never `attachDir()`, cleaned in a `finally`.
- **Uploads** (`files/upload-*`, `mcp/upload-tool.ts`): `create_upload` mints a slot and a command; bytes go over HTTP (a shell step is unavoidable). Slots live in `uploadDir()` (`~/.metro/uploads`, Metro's own folder; it was `/tmp/metro-uploads` until 2026-09-26, which the old root daemon had created 700, so the `metro` user got EACCES on every `create_upload`), 30 min TTL read on every lookup, reaper every 60 s. 64 MiB per file, 512 MiB live total. Anything not authorized is a flat 404 (an upload id is a capability). The PUT url names the daemon that minted it.
- **An over-size chunked upload DRAINS (capped at 2x), it does not throw**: throwing destroys the socket in Bun and the client hangs. `streamToSlot` removes its own `.part` on failure.
- A send does not consume an upload, so a retry after a timeout works.
- **Outbound reporting is derived, never asserted.** `assertDelivered` compares labels to `atts.length` on every path; fewer labels is an error. **Each station builds its label list inside the send loop, after each push resolves, never by mapping the input.** Add every new station to `test/send-attachment-honesty.test.ts`.

### Organization connectors (issue 254, Less 2026-10-09: option A; reached only through mcp.metro.box since 2026-10-14)

- **Connectors belong to the organization**: they live in api.metro.box's Postgres, each assigned to zero, one or many agents, and an agent reaches them only through mcp.metro.box, which calls the vendor itself, so **no connector credential, url or revision ever reaches a box**. The daemon keeps no connector of its own, and boot deletes the files the old box path left (`removeConnectorLeftovers`, regular files only).
- **No switch, one key**: without a usable `METRO_CONNECTORS_KEY`, every route that seals or opens a secret answers 503; routes that hold no secret still work.
- **No plaintext secret in the database, ever.** A connector's secret is one AES-256-GCM sealed string bound to the owner and the connector id. **One key seals every secret: `METRO_CONNECTORS_KEY`**, never in the database, the repo or a log; changing it makes every stored secret unreadable.
- **Agent identity:** each enrollment makes a new Ed25519 key, written to `<agents dir>/agent-key.json` (0600, never in the agent view, a bundle or an export) only after api.metro.box confirmed it, so enrolling again rotates it and a failed enrollment leaves nothing behind. A key already bound to another agent is refused (409). **The page enrolls by itself** when the box answers `sync.enrolled: false`.
- **An agent request carries `Authorization: MetroAgent <key id>.<ms>.<nonce>.<signature>`** (`@metro-labs/http/agent-signature`), checked against the service's own host, and refused from a browser, with a clock more than 5 minutes off, with a small-order or non-canonical key, for a deleted or moved agent, or with a nonce already seen. **An agent route that changes state must keep its nonces in Postgres first.**
- Full rules (sealing, enrollment tickets, nonce budgets, the `box_keys` rename, the wire cutover): `docs/rules/CONNECTORS.md`, Organization connectors.

### Access keys and agents without a server (`agent_tokens`, `agents.kind = 'remote'`, Less 2026-10-23, `docs/MCP-SERVER.md`)

- **What it is**: an agent row of kind `remote` with no box (`host` null), created by an organization admin. Connectors are assigned to it like to any agent; enrollment refuses it (409), so no daemon can take its row.
- **Access keys** (`agent_tokens`): any agent has them. A key is `mcp_` plus 32 random bytes, answered once; only its SHA-256 is stored; 20 live keys per agent at most; a revoke keeps the row. **Scopes** are `connectors`, `gateway` and `memory`; every key made before scopes has `{connectors}`, so none gains power silently.
- **mcp.metro.box takes either credential**: a box's MCP token or a live access key of an agent still in the key's organization; everything else is the same code. Every `needs_approval` answer carries its metro.box link, and an access key's approval is posted in no chat.
- **Sign in with Metro (OAuth)** (2026-11-04): any MCP client can add `https://mcp.metro.box` with no key; an organization admin picks the agent on metro.box, and the token endpoint makes an ordinary access key (no expiry, no refresh token; Revoke ends it).
- **On the page**: a remote agent is `RemoteAgentScreen`, and **nothing on its page calls a box** (`NO_SERVER_BASE`, `NoServerError`). Full rules: `docs/rules/CONNECTORS.md`, Access keys and agents without a server.

### mcp.metro.box (`mcp-server/`, `docs/MCP-SERVER.md`)

- **On by default** (2026-10-14): the daemon talks to `https://mcp.metro.box` unless `METRO_MCP_SERVER_URL` names another url. **An empty `METRO_MCP_SERVER_URL` turns it off** (dev and tests).
- **The MCP token** (`<agents dir>/mcp-token`, 0600) is made once the agent is enrolled and registered by its SHA-256 only. **The token never leaves Metro's folder**: the daemon itself sends it, and the agent view never carries it.
- **The approval relay** (`McpServerLink`) keeps one signed long poll open and hands each approval it receives to `holdServerApproval` (see Tool policies and approvals).
- **A metro notice** (`from: metro://metro`) goes through the bus like any event, but the inbound relay skips the sender allowlist for it.
- **Connector events** (`docs/CONNECTOR-EVENTS.md`): the box takes them with its own signed long poll (`McpEventLink`, **never more than one request a second**). **A connector event is its own kind of bus event, never a station**: its line is `metro://connector/<agent id>/<connector id>`, no chat logic applies to it, **every value from outside is neutralized where it lands**, and every tool that takes a `line` refuses a connector line.
- `hooks/guard.mjs` allows `mcp__metro__tool_search` on every thread and keeps `mcp__metro__tool_call` off the main thread. Full rules: `docs/rules/CONNECTORS.md`, The box's link to mcp.metro.box.

### Sign-in and ownership

- **api.metro.box keeps the accounts** (since 2026-11-16; WorkOS was removed on 2026-11-17, `docs/OWN-ACCOUNTS.md`): users, organizations, members and sessions live in Postgres. **Sign-in is Google or Microsoft only**, called by api.metro.box itself (PKCE S256, a nonce, the id_token checked), and an email counts only when the provider proves it. An admin adds a member by email; there is no email code, GitHub, invitation email or login link.
- **Linking**: a known identity first, a new one only by a proven email and only to a person with no sign-in yet, never two people merged.
- **Tokens**: RS256 access tokens (`iss` exactly `https://api.metro.box`, 10 minutes) and rotating `mrt_` refresh tokens; a refresh token Metro did not make is refused. Zero cookies: the page sends `Authorization: Bearer` to metro.box and to every box.
- **The owner check lives in one place:** `routes/bearer.ts` `installBearerSessions` refuses a token for another organization with 403 (`test/bearer-session.test.ts`). The agent, account, connector, Claude, model, server and terminal APIs only check that a session exists, plus `requireAdmin` where listed. There is no per-API `authorize` hook and no `?project=`: the daemon ignores a `project` query, and `/api/mode` has no `project` field.
- **A box verifies the token offline** (`packages/http/src/user-token.ts`: RS256, Metro's issuer only, the key set cached). **The owner is the organization: the token's `org_id` must equal `.owner`**, else 403.
- **The page's organization belongs to the tab, the session to the browser** (2026-10-16): a switch in one tab never moves another tab, and **only a refused refresh of the tab's own organization clears the session**. Details: `docs/rules/APP.md`, The organization belongs to the tab.
- `METRO_OWNER` (`--owner`) is written to `.owner` only when no organization owns the box yet, so a unit's old value never undoes a move (`boot/local-owner.ts`). A `.owner` still holding a wallet address reads as no owner.
- **Who gets in, who may create an organization** (`auth/operator.ts`): an approved user, the operator or a member of an organization is let in. **The operator is only the user id in `OPERATOR_USER_ID`** (never an email). **Only an approved user or the operator may create an organization**; being added as a member never grants it.
- Single-path owner routes (`server/*`, `terminal/api`) go through `sessionRoute` in `http/api-http` (path and method match, OPTIONS, 405, session, admin by method, `apiFailure`). One-time single-use tokens with a TTL (OAuth `state`, terminal tickets) are `ticketStore` from `core/tickets`.
- **`requireAdmin` gates:** stop and restart, the update POST, the Terminal, agent delete, the bundle and restore, `POST /api/owner`, non-GET Claude `session` and `setup` routes, and the session file PUT. Keep the `ADMIN_ONLY` pattern in `claude/api.ts` matching the full path.
- metro.box: the server list and admin APIs take the bearer only; the owner is always the signing organization, never a value from the body. Operator pages check `isOperator`. Waitlist status is checked at the callback and on every refresh.
- Each sign-in rule above in full (providers, linking, tokens, the box's key cache, the operator): `docs/rules/HTTP-API.md`, Sign-in and ownership.

### Export and import

- A `.metro` file is gzipped JSON sealed with a **passphrase** (`packages/client/src/export/passphrase.ts`: PBKDF2-SHA256 600k, AES-256-GCM, envelope `v: 2`; WebCrypto when the platform has it, else the same maths in pure JS, `export/primitives.ts`, for the phone). A `v: 1` wallet-sealed file fails as not a metro export file.
- The agent id and key are never in the file; import fills in the local agent's. Import modes `append` and `overwrite` never delete what the file does not mention.
- `GET /api/agents/<id>/bundle` and `POST /api/agents/restore` move the plaintext bundle between the page and its own box only, never to metro.box. The bundle carries no connector (`connectors: []`); a restore still accepts an old bundle and ignores its `connectors` (answers `connectors: 0`).
- **No model setup in a bundle or a `.metro` file** (2026-10-15): the model setup belongs to the organization (see Organization models). A new file has the sections channels, skills, memory and sessions; an older file's `model` section is read past and dropped, and a restore ignores a model setup.

### Stations

**Full rules per station: `docs/rules/STATIONS.md`. Read it before touching any station, train, `read` or `send`.** The essentials:

- **XMTP single writer:** only one process may write an MLS inbox; a second burns the 10-installation budget. So `metro serve` refuses a second instance, and two boxes must never run the same agent. Accounts are ZeroDev Kernel smart accounts on Base. **A sender id is the inbox id (64 hex), not the wallet address** (`resolvesSenders` looks it up). XMTP has no push.
- **WhatsApp:** `connectionReplaced` is terminal. **Only `tctoken` and `lid-mapping` are persisted.** **A message key is never synthesized** (an unknown message fails loud). The send verdict is read from `sock.ws` (`CB:ack,class:message`). `sock.end()` must be awaited. Never run a second Baileys client on live credentials. The train reports each account's live state (`reportsStatus`), never a saved flag. Pair again takes only the same number.
- **Telegram user account (`telegram`):** the session is a full-account secret, single writer, ToS risk.
- **Threema:** end-to-end mode only, the private key never leaves the train, the callback checks the MAC first (down train 503, refusing train 400).
- **Gmail and Outlook are not stations** (removed 2026-11-14): mail reaches the agent through organization connectors with events (`docs/CONNECTOR-EVENTS.md`). A box with a leftover mail channel is cleaned at boot, never fatally (see Station naming).
- **Webhook:** the url names `webhookId`, never the account id; the whole url is the credential; anything else is a flat 404; the route stays before the monitor router; attaching is refused on a local daemon today. `list_accounts` never carries a url with a secret in it.
- **`read` is the one verb for history and lookups** (`mcp/read-tool.ts`, `line` required); the daemon adds `ignored: [...]` for filters a station does not declare in `readFilters` (only `message_id` is left).
- **The daemon checks a call's verb against the station's `messageVerbs`** before any train call; trains do not refuse verbs themselves. A train action nothing names is dead code: delete it.
- **Stage frames and wallet cards go with XMTP `send`** (`frame: {…}`, `wallet: {…}`); there is no frame tool. XMTP `delete` sends the XIP-76 request (and Stage's own `deleteRequest` exists for Stage types); there is no `edit`.
- **A train builds its events with `@metro-labs/core/stations/train-events`**; never hand-build an `attachmentSaved` envelope. Verb mapping is `makeStation`'s `normalize` with `messagingAliases`. Account stores come from `makeAccountStore({ prefix })`. **Every line carries its account segment**; there is no implied `default` account.
- **Receiving is never held for a profile lookup**; anything costing a network call is behind `get_profile`.
- `typing {line}` is a write verb the agent chooses to call; only WhatsApp, the Telegram bot and Discord declare it. An inbound Discord edit reaches `metro tail` only.

### Claude Code on the box

- `claude/files.ts` reads Claude Code's own files under `METRO_CLAUDE_DIR`, `CLAUDE_CONFIG_DIR` or `~/.claude`. Names are validated with regexes before a path is built; the URL is split before decoding.
- **The page browses folders like a file manager, never a tree.** The machine's Files tab shows the agent's home **read as the agent** (`GET /api/files`, admin), so it shows exactly what the agent can open; without an agent user it answers 409 and never falls back to the daemon's own home. Details: `docs/rules/APP.md`, Folders and Files.
- **Sessions live in Metro's database** (`docs/SESSIONS-IN-DB.md`): the daemon saves the agent's project folder as Claude Code writes it, and the page reads sessions only from api.metro.box.
- **Settings are resolved by id through their own listing, never by building a path.** Writes go through `writeAtomic` (`core/secure-fs`: temp file then rename, keeps the file's mode, 0644 for a new one, or the mode passed in; never `writeSecure`, which would force 0600), refuse non-object JSON (400) and a stale `seenAt` (409).
- **Setup applied at boot** (`claude/setup.ts`): the worker agent is written when missing and refreshed only when its sha256 is in `PRIOR_WORKER` (**add the previous hash whenever `WORKER_AGENT` changes**). No skill is written or removed. Privacy env and metro's hooks are merged into `~/.claude/settings.json`. **Sessions are kept on every box, privacy on or off** (`cleanupPeriodDays: 36500`).
- **The box installs no Claude Code of its own** (2026-10-15): the session and the memory routine run the Claude Code bundled with the pinned Agent SDK, so the SDK pin is the one Claude Code version on a box.
- **The session watcher** (`claude/session.ts`) keeps tmux session `metro` running `metro agent`, and **after a metro update restarts it only when something it loaded at start changed** (a fingerprint kept in `claude-session.json`). **Anything new the runner reads only at start goes into that fingerprint.** **That restart waits while the agent works**, 6 hours at most.
- **A Claude subscription token is never minted on a box** (2026-10-16): a compromised agent could copy it. The admin signs in with Claude on the Gateway page, where api.metro.box runs Claude Code's own `claude setup-token` (2026-12-19), or pastes a token made on their own computer; **metro never re-implements claude.ai OAuth**.
- This section in full: `docs/rules/SDK-RUNNER.md`, Claude Code on the box.

### Three users on every box: root, metro, agent (`metro-user/`, `agent-user/`)

**Full rules: `docs/rules/BOX-USERS.md`. Read it before touching `metro-user/`, `agent-user/`, the helper, the install, the session scope, scheduled jobs or the memory routine.** The essentials:

- **Why:** on 2026-09-25 an agent sent mail with the Outlook refresh token it found in `~/.metro`, because the daemon and Claude Code both ran as root. **A Linux daemon runs only as the system user `metro`, Claude Code only as `agent`, and root is reached only through one checked helper.** A root daemon on Linux is refused. macOS dev (no agent user) keeps plain paths.
- **Layout:** `/var/lib/metro` is 711, its `.metro` 700, `.npm-global` open so the agent can run the CLI; `/home/agent` is 711. `openMetroHome` and `closeMetroHome` repair the modes at every start and every 5 s; every other entry of the metro home is closed.
- **Sudo rules:** `metro ALL=(agent) NOPASSWD: ALL` and `metro ALL=(root) NOPASSWD: /usr/local/lib/metro/root-helper *`, nothing else, no `Defaults` line. Sudo logs every call; keep it.
- **The helper** (`/usr/local/lib/metro/root-helper`, `HELPER_VERSION` 3, one source `helper-script.ts`) knows a fixed list of commands, each checked. Unused commands stay so the helper text does not change. **Root never runs code from a path metro can write**: the root side follows updates through `upgrade <version>`, which installs only a version with npm's sha512 and a Sigstore provenance from `bonustrack/metro`'s `publish-cli.yml` on `main`. Moving that workflow, its branch or the repo stops every box's root side from following.
- **Everything runs as the agent through `asUser`** (`sudo -n -u agent -- env -i …`; never `runuser`), with `PATH=/usr/bin:/bin`, a time limit and checked output; only the agent's own programs keep its path (`asUserSession`). Nothing is spawned with the agent's home as cwd. Writes into the agent's home go through `home-fs.ts` (as the agent, so a planted symlink cannot redirect them); reads go through `agent-user/agent-fs.ts`, and a link out of the home is read as the agent.
- **The agent reads a key-free copy of the Metro files** (`view.ts`, `<home>/.metro/agents`). `connectors.json`, `voice.json`, `agent-key.json`, `mcp-token` are never copied. Nothing trusts the agent's copies.
- **An inbound file reaches the agent as its url only.** A `send` attachment by `path` or `url` is read or fetched as the agent.
- **metro.box chat files live in `<agent home>/chat-files` and are written, copied and cleaned only as the agent**; a file the agent shares is copied as the agent, never read by metro (`docs/CHATS.md`, Files).
- **The Claude session's memory:** the unit has `OOMPolicy=continue`, and the session's tmux runs in its own scope with `MemoryMax` 80% of the box and **`MemoryHigh` the same value, never lower**.
- **Scheduled jobs:** the page lists the agent's jobs only; root's jobs never show.
- **The memory routine is a routine on metro.box** (2026-12-18): api.metro.box makes one named Memory for every agent with a server, once, and its chat turn calls the chat session's `memory_routine` tool, which runs the launcher the daemon writes (`~/.metro/bin/memory-routine`) and reports what it printed. The daemon owns no cron line: boot removes the block an older version wrote. The run itself is unchanged: `metro memory` loads the `memory` skill through Metro's `skill` (a failed load skips the run), has only Metro's `memory` and `sessions` tools, no file access and **no Bash, ever**. **The crontab is read strictly**: a failed read must throw, never read as empty.
- Checks outside the gate: `bun run metro-user-check` (Docker, ask Less before starting it), `bun run secret-modes`, `bun run secret-boundary-check` (on a box, as the agent).

### Organization models and the model gateway (`packages/inference`, `apps/daemon/src/gateway/`, `docs/ORG-MODELS.md`, next: `docs/GATEWAY-SERVER.md`)

**Full rules: `docs/rules/MODELS.md`. Read it before touching `packages/inference`, `apps/gateway`, `apps/daemon/src/gateway/`, `apps/api/src/models/` or the Gateway pages.** The essentials:

- **The setup belongs to the organization** in api.metro.box's Postgres (`model_connections`, `model_routes`, `model_hosts`). Providers: OpenRouter, Routeway, Codex (two sign-ins), Anthropic with an API key or a Claude subscription, Amazon Bedrock, Gemini (2026-12-02, an unofficial sign-in). Each agent uses the organization's default route unless an admin sets an override.
- **A route is `{primary, fallbacks, helpers?, effort?}`** (8 fallbacks at most) and always has a primary. **No route means no model**: the gateway answers 503 and the session does not start. `PUT /api/models/route` keeps a stored `helpers` or `effort` the body leaves out; `null` clears it.
- **One sealed secret per connection** (`METRO_CONNECTORS_KEY`, additional data `metro-model/v1`). No API answers a secret to the page. **A refresh token never leaves api.metro.box.** A Claude token and a Routeway key are checked before they are kept. **A Claude subscription token is never minted on a box**: Sign in with Claude runs Claude Code's own `claude setup-token` on api.metro.box (2026-12-19, `docs/rules/MODELS.md`).
- **Delivery to the box carries no credential** (`POST /api/agents/models`, `credential: null`). The box keeps it in memory; **only a 401 with code `agent_key_missing` clears it**, every other failure keeps the last good copy.
- **The box routes nothing (beta.324): it relays its model requests to gateway.metro.box** (`gateway/relay.ts`) with its MCP token. The agent key, `x-api-key` and Claude Code's own `authorization` never leave the box. `METRO_GATEWAY_URL` empty means no gateway (503). The box's Model API is read-only apart from `POST /api/model/sync`.
- Claude Code on the box talks to `/gateway`; auth is the agent key in `x-metro-key`, never `Authorization`.
- **The Anthropic route is verbatim apart from the credential**; re-serialize only when metro changed something. **A provider refusing the stored credential is relayed as 403, never 401** (a 401 makes Claude Code discard its own login).
- **MCP tool search: metro does the API's part for every route** (`fitToolSearch`, stateless), so there is no tool search beta upstream.
- **Effort policy** (`effort.ts`): main thread `low`, subagents `max` by default, `asked` leaves the request as sent, and **a compaction always runs at `low`**. A web chat's effort and model (`x-metro-effort`, `x-metro-model`) apply to that request only (`docs/CHATS.md`). Anything metro reshaped is retried once as the client sent it on a 400. **A Codex request that asks no effort gets the route's level for its thread instead of `medium`** (`metro` or a box's main thread, `metro-workers` or a subagent); no other route gains an effort the client did not send.
- **Fallback models:** each request walks the chain and skips a held model (a usage window above 95%, or a 402 or 429 it answered). Nothing is retried once a stream has started. **Usage stays free**: a hold never comes from a request that spends usage. On the helper chain the step's model always wins.
- **A provider failure is logged once, never the request.** Every provider stream has an idle deadline; non-Anthropic routes get 25 s pings.
- **Every model list the page shows is the provider's own, kept an hour.** Usage windows come from real answers and free probes on gateway.metro.box.
- **Metro never re-implements claude.ai OAuth.** The Codex "Sign in with a code" route and the Gemini sign-in (Google's Antigravity client, against Google's terms) are unofficial.

### Voice calls (`apps/daemon/src/voice/`, issue #112)

**Full rules: `docs/rules/VOICE.md`. Read it before touching `voice/` or the XMTP call codecs.** The essentials:

- **The box answers a Stage call itself.** Call invites and signals go to `voice/calls.ts` **before the bus**, so a call never reaches the agent as text, `/api/tail` or the replay ring.
- **Who is answered:** a fresh invite, one call at a time, voice on with a key, and a caller the channel's **allowlist** names (`mayCall` in `agents/map.ts`); **a channel open to anyone (`*` or an empty list) takes no call** (Less, 2026-11-15).
- **The box always leaves a call it joined** (`leave` on hang-up, on shutdown, and a sweep at start), because Stage keeps a call alive while anyone is in its roster.
- WebRTC through werift on **UDP ports 40000 to 40100**; speech to text and speech through ElevenLabs (`voice.json`, 0600; `GET /api/voice` never answers the key).
- **A call goes into the agent's own Agent SDK conversation**: no second session. **Speech is an explicit action on `send`** (`speech: {callId, generation, sourceId}`); plain assistant text is never spoken.
- **Barge-in only cuts audio the caller can hear** (2 or more words while speech plays). **A spoken yes never approves.**

### The Agent SDK runner (`packages/sdk-runner`, issue #119; the only runner since 2026-10-15)

**Full rules: `docs/rules/SDK-RUNNER.md`. Read it before touching `packages/sdk-runner`, `metro agent` or the session watcher.** The essentials:

- **The only runner:** the watcher runs `metro agent` in tmux session `metro`. There is no runner choice and no `metro claude`.
- **The runner, not Claude Code, is the MCP client of `/mcp`**: each `notifications/claude/channel` becomes a `<channel source="metro" …>` user message, and the session gets the metro tools from an in-process SDK MCP server named `metro`. Tool names stay `mcp__metro__*`.
- **Approvals:** `canUseTool` sends `notifications/claude/channel/permission_request` with a 5-letter id (the `APPROVAL_ID_RE` alphabet, which the metro.box link carries). **Only an approval the main thread itself waits on stops chat intake.**
- **One model, the Gateway page's** (`METRO_RUNNER_MODEL`); `ANTHROPIC_MODEL` is dropped. Only that model is allowed, written with `applyFlagSettings`, never the `settings` query option. **A model change applies live** through `notifications/metro/model {model}` (a contract between `mcp/index.ts` and `sdk-runner/src/link.ts`); fallback models need nothing from the runner.
- **Restart and the ledger:** the session id and the chat messages pushed but not consumed live in `~/.metro/agent-session.json`; one runner per home (process lock). **A full ledger (200 rows) never ends the session.**
- **Live activity** (`~/.metro/agent-status.json`): never prompts, thoughts, summaries or tool I/O; of a helper only its one-line `description`.
- **Compaction:** at 80,000 tokens after a quiet minute, at once above 120,000; running workers never hold it back; never during a live call.
- **`Workflow`, `ScheduleWakeup` and `ReportFindings` are off** in the runner and chats (`UNUSED_TOOLS_OFF`, 2026-12-18): 7,300 tokens of tools no agent called, on every main and chat call.
- **The store:** the runner runs the Claude Code bundled with the pinned SDK. **One number moves both: `@anthropic-ai/claude-agent-sdk` in `packages/sdk-runner/package.json`** (api.metro.box's two Claude Code packages for Sign in with Claude follow it; a test fails otherwise). One preparation at a time (`<store>/.prepare.lock`), and a lock is never left empty.
- `bun run sdk-runner-check`, `sdk-runner-long`, `sdk-runner-model` and `sdk-runner-activity` are outside the gate and cost a few dollars.

### Chats on metro.box (`chat/`, `apps/api/src/chats/`, `docs/CHATS.md`, 2026-11-27)

- **Each chat is its own Claude Code session on the agent's box**, resumed from Metro's `chats.session` (read once per boot; a failed read refuses the message, never starts afresh); the daemon runs `metro chat` as the agent for each message, and `METRO_SESSION=chat` makes the session-start rules stand aside and the guard keep only that refusal. Only an agent with a server chats.
- **A quiet chat session is kept 10 minutes for the same person's next message** (2026-12-18, `chat/kept.ts`): it takes that message only when the author, the sender, the effort and model choice and the files a new `metro chat` reads all match, so no right passes from one message to the next. Details: `docs/rules/SDK-RUNNER.md`, Kept chat sessions.
- **api.metro.box decides who reads and writes; the box only checks a chat ticket** (`@metro-labs/http/chat-ticket`: RS256 with the sign-in key, `typ: metro-chat`, never a sign-in token): send (2 min, bound to the message, the SHA-256 of its text, the bearer's user, the enrolled server and `.owner`, used once) or view (15 min). Refusals are 403, never 401.
- **Titles and messages are sealed** with `METRO_CONNECTORS_KEY` (`metro-chat/v1`). A chat is private to its starter and the people and roles they add, or open to the organization. **Only an organization admin shares a chat outside it** (a guest by email, or a read-only public link through which nothing is ever written). A read-only person or guest gets no chat ticket, and **a guest who writes never answers an approval**.
- Live replies stay in the box's memory only (long poll, 10 minutes after the end); approvals of a chat wait in the chat, never on the agent's Home; a lost session is not resumed.
- **A chat has a project, a status and labels whose names belong to the organization** (`chat_tags`, plain text, 2026-12-17), and a priority from a fixed list (Urgent, High, Medium, Low, `chats.priority`, 2026-12-18): anyone who can open the chat changes them, each change leaves one line in the chat, and the agent uses `chat_tags` in the chat session for the status, the priority and the labels, never the project or the members.
- **Routines made on metro.box** (2026-12-18): api.metro.box keeps the schedule and starts each run as an ordinary chat turn with a 10 minute token marked `use: run`: **`bearerSession` refuses it by default, and a box takes it only on `POST /api/chat/turns`**. Every agent with a server gets one routine named Memory, made by Metro once. Chats and routines in full: `docs/rules/HTTP-API.md`, Chats and routines.

### Monitor transport

- Only `GET /api/tail` (live SSE, no replay), same auth and scope as `/mcp`. **Keep it minimal: no history, no ring buffer, no train-call route.**

## HTTP surface

### The daemon (one port, `METRO_WEBHOOK_PORT` or 8420)

**Mount order is load-bearing: the monitor router claims all of `/api/*`, so anything under `/api/` must be mounted before it** (`handlePreMcpRoutes` in `routes/http.ts`).

| Route | Auth | Note |
| --- | --- | --- |
| `GET /health` | none | `{status, version, uptime}`. Never gate or break it. |
| `/gateway/v1/messages`, `/count_tokens`, `/models`, `/responses` | agent key in `x-metro-key` | Model gateway. `HEAD /gateway/api/hello` is open. |
| `GET /api/mode` | none | `{mode: 'local', owner, version}`, CORS with private-network allowed. `stopped: true` while parked. |
| `GET /api/session` | bearer | `{subject, role}`, the page's boot gate. |
| `GET /api/agents`, `/api/agents/<id>/accounts…` | bearer | The one agent as `{id, name}` (no key, no delete; `connector_ids` went on 2026-10-14), `tools` per station, `reportsStatus`, `pairAgain`, `forwardsUpdates` (station lists), account attach, pair again (`POST …/repair`, then the attach session routes), allowlist, policy, enable, senders, resolve, XMTP name, forward. |
| `POST /api/chat/turns`, `…/turns/<message>/events\|stream\|stop\|answer`, `/api/chat/live[/stream\|stop\|answer]` | bearer and a chat ticket | A metro.box chat reply: start, long poll, stop, answer an approval; `stream` is the same reads as Server-Sent Events (the ticket in the body, `id:` the view's `seq`, `: beat` every 15 s, ends with the saved reply or the ticket, 100 at once, `docs/CHATS.md`). A bearer outside the organization passes only with a ticket marked `guest`, and never answers an approval. |
| `GET /api/approvals`, `POST /api/approvals/<id>` | bearer | Everything waiting for the owner: Claude Code permission prompts, the daemon's channel approvals and mcp.metro.box's; `{decision: allow\|deny}` answers one. |
| `GET /api/agents/<id>/bundle`, `POST /api/agents/restore` | bearer, admin | Plaintext bundle for the page's own export. |
| `/api/claude/…` | bearer (session/setup writes are admin) | Session, setup, settings. Gone: `version` (2026-10-15), `login` (2026-10-16), the skill editor and `skill-source` (2026-12-02), `memory` (2026-12-03), the skills listing and its sync (2026-12-06), every session route and `projects` (2026-12-14; sessions live in Metro, `docs/SESSIONS-IN-DB.md`). |
| `GET /api/model`, `/api/model/snapshot`, `POST /api/model/sync` | bearer | The effective route from the organization with its source, sync state, usage and chain, the helper chain and the effort, and a fresh fetch of the organization setup (see Organization models). Never returns a key or a token. |
| `GET`, `PUT /api/voice` | bearer, PUT admin | Voice call settings (provider, key, voice, language, on/off). Never returns the key. |
| `GET /api/server` | bearer | Machine facts (versions, host, public address, disk; the page's health line reads the disk). There are no usage charts since 2026-12-18. |
| `POST /api/stop`, `/api/restart`, `/api/update` | bearer, admin | Exit 76 or 75 after answering; 400 if not started by `metro serve`. |
| `POST /api/owner` | bearer, admin | Hand the box to another organization. |
| `/api/terminal`, `POST /api/terminal/tickets`, `ws /api/terminal/<ticket>` | bearer, admin, then a one-time ticket in the path | tmux in a Bun PTY. Ticket in the path, never the query: Tailscale Funnel, the public address until 2026-12-18, stripped query strings on upgrade. |
| `/api/uploads…`, `/attach` | agent key, upload ticket or attachment grant | See attachments. |
| `POST /api/enrollment` | bearer, admin | Enroll this agent with its organization on api.metro.box: `{ticket}` in, `{server, organization, keyId}` out (see Organization connectors). |
| `POST /api/webhooks/<id>/<token>` | the url | Webhook inbound (attach currently refused). |
| `POST /api/threema/<id>/<token>` | the url, then MAC | Threema callback. |
| `GET /api/tail` | agent key | Monitor. |
| `/`, `/mcp` | agent key | MCP. |
| `POST /api/start` | none | Only on the parked stub from `metro serve`. |

### api.metro.box, gateway.metro.box and mcp.metro.box (`apps/api`, `apps/gateway`, `apps/mcp`)

**Route tables and the rules of each service: `docs/rules/HTTP-API.md`. Read it before adding or changing a route on any of the three.** The essentials:

- **api.metro.box never answers 502 or 504; an upstream's refusal is a 503**: a proxy in front (Cloudflare until 2026-12-17) replaces an origin 502 or 504 and drops the CORS headers.
- On api.metro.box the owner is always the signing organization, never a value from the body. Only an organization admin adds an agent. Operator pages (`/api/admin/*`) check `isOperator` (the stored email or `OPERATOR_USER_ID`). `GET /api/icons` and the OAuth callbacks are the open routes.
- **gateway.metro.box** (`apps/gateway`, `docs/GATEWAY-SERVER.md`) runs `packages/inference` for every organization: `POST /v1/messages`, `/v1/messages/count_tokens`, `GET /v1/models`, with a box's MCP token or an access key with the `gateway` scope (which must name model `metro` or `metro-workers`). The caller's credential headers are dropped before anything goes upstream. `POST /v1/responses` (same callers) takes Codex's own requests for a `codex` account, the model as `<connection id>/<model id>` in the body, and sends them to ChatGPT as Codex wrote them apart from `model` and the credential, streaming the answer back byte for byte (`docs/rules/MODELS.md`, Codex's own requests). One `model_calls` row per attempt, **never content** (`quietProviderText`, `test/e2e.test.ts`). Two copies of 2 GB; do not shrink them.
- **mcp.metro.box** (`apps/mcp`, `docs/MCP-SERVER.md`) serves `tool_search`, `tool_call` and, only there, `list_connectors`, plus `skill`, `skill_file` and `skill_save` (`docs/SKILLS-OVER-MCP.md`; the built-in `stage` and `memory` only to an access key or a box that sends `x-metro-skills: builtin`), `memory` (a box's own token, keys with `memory`), and `metro/rules` and `metro/memory` to a box's own token: read from Postgres on every call, each `skill` call one `skill_uses` row, never its arguments or contents, and a failed insert never fails the call. **The address shown to people is `https://mcp.metro.box`; never drop `/mcp`**, which services already use (both paths have their own OAuth resource metadata). A tool is `<connector key>.<tool>`. The policy (organization and agent layers, the stricter wins) is read from Postgres on every call; Ask records an `mcp_approvals` row that works once, for that tool and those arguments, within 10 minutes of the answer. **Tool lists are answered from a cache, never by waiting on a vendor that has a list** (`ToolLists`, `connector_tools`). **`tool_search`'s `structuredContent` must hold everything the text does.** Every call is one `mcp_calls` row, never the arguments or the result, kept for good. Agent routes keep their nonces in Postgres (`agent_nonces`). **A new Ask queues one phone notification per approval id** (`created` from `ApprovalStore.request`, `approval-push.ts`, a `push_outbox` row): title, tool title and connector name and the approval page link only (with ids, the shape `approvalLinkHash` on the phone accepts), never the arguments; written after the answer, never awaited. **mcp.metro.box never calls Expo**: api.metro.box sends.
- **mcp.metro.box also receives connector events** (`docs/CONNECTOR-EVENTS.md`): opt-in per assignment (`connector_agents.events`, default none; only an agent with a server), one `events/subscribe` per wanted event kept alive by a reconciler that claims each row (no global lease), a webhook at `POST /v1/events/<subscription row id>` (Standard Webhooks, refusals before any database read), the who-can-write gate from the server's own descriptor (`_meta["box.metro/sender"]`), events sealed at rest until the box takes them through `POST /v1/inbox`, 7 days at most, and one `mcp_calls` row of `kind = 'event'` per event. **Never log or store an event's data, its sender or a cursor in the clear.**

## Database (migrated by `apps/api`)

- **Postgres belongs to `apps/api` and `apps/mcp`, and only `apps/api` migrates it.** The daemon has no `drizzle-orm`, `postgres` or `drizzle-kit`.
- **Every service, migrations included, connects through PlanetScale's PgBouncer in transaction pooling** (port 6432 in `DATABASE_URL`, since 2026-12-16; the database allows 25 connections). So only transaction-scoped locks (`pg_advisory_xact_lock`), `prepare: false` on every client, and no LISTEN/NOTIFY, session `SET` or other session state. Details: `docs/rules/DATABASE.md`.
- **Tests that need the database run the real migrations on PGlite** (`test/pglite-db.ts`, a dev dependency, never in an image); the store functions they test take the database as an argument.
- **Every table, its columns, its migration and its store functions are in `docs/rules/DATABASE.md`.** Read it before adding or changing a table, a column or a migration.
- **Every read of an assignment or an agent key must also match the agent's current owner.**
- Config `apps/api/drizzle.config.ts`, SQL in `apps/api/drizzle/`. **Migrations are hand-written with a journal entry**; `drizzle-kit generate` cannot be used. `test/migrate.test.ts` pins journal integrity. The 35 historical migrations were squashed into `0000_baseline.sql` on 2026-09-23, stamped `when: 1788557725042`, the last migration production had applied, so the migrator skips it there and builds the three tables on a fresh database (checked on a throwaway Postgres both ways). **A new migration must carry a `when` greater than that**, or production never runs it; the test pins it.
- **Migrations run in `deploy.sh`'s one-off `migrate` container before any new container starts, never at boot.** A failure stops the deploy and the containers before it keep serving. **`db:migrate` tries again only when the database cannot be reached.** **A column drop ships one deploy after the code stops naming the column.** Details: `docs/rules/DATABASE.md`, Migrations and tests.
- **One `Dockerfile` builds api, mcp and gateway** (the `SERVICE` build argument picks the stage). **It must use `CMD`, never `ENTRYPOINT`**: the `migrate` service's `command` (and Fly's `release_command`) replaces `CMD` only, so an `ENTRYPOINT` would boot a server in the migration container that never exits.
- **`drizzle-kit` is a runtime dependency** of `apps/api`, because the image installs `--production --filter @metro-labs/api`. The filter is load-bearing too: it keeps station SDKs and daemon source out of the image.
- **A new table with an `owner` or `organization` column** must cascade from `organizations` or be listed in `apps/api/src/db/organization-deletion.ts` (the operator's Delete organization); a guard test fails otherwise.
- Ids everywhere are 11-char base64url (`core/ids.ts`), opaque. Unique-violation checks go through `isUniqueViolation` (`@metro-labs/connectors/db/errors`), which walks `cause`.

## The app (`apps/app`, `packages/client`)

**Full rules: `docs/rules/APP.md` (every page, component and wording rule). Read it before building or changing any screen.** The essentials:

- **One Expo app for metro.box and the phones, like Stage**: Expo Router, React Native, react-native-web, `@stage-labs/kit` for every screen. A platform file (`*.web.tsx`) only where the web and the phone must differ.
- **`packages/client` holds everything without React** and reaches the platform only through `platform.ts` (`configurePlatform`). **Not an MCP client**: the app must never import one.
- **Hash addresses are unchanged**: `#/<org slug or id>/<agent slug or id>/<page>`; `#/<org>` is the chats home, the agents list `#/<org>/agents`. **The whole app renders from the root layout**, so the query cache and the sign-in survive every navigation.
- **A navigable thing is a `RouteLink`** (or `TextLink`). The child's style must be flat (`StyleSheet.flatten`), and a click must go through the router, never the browser following the href (`test/route-link.test.ts`).
- **The shell** is a sidebar (320 px by default, resizable and kept per browser like Stage's, `lib/pane-width.ts`) and a detail on a wide screen, and one of the two at a time on a narrow one: no tab bar, and no rail but the narrow strip a closed sidebar leaves on a wide screen (logo to open it, New chat, Search, Scheduled, the account). The sidebar is the chats list, or Settings (Agents, Machines, Connectors, Skills, Memory, Gateway, Organization), whose lists are pages. **Everything about an agent's server is on its machine page** (`#/<org>/machines/<agent id>`: Overview, Files, Access, Settings), never on the agent. The web scrolls the document, the phone a ScrollView (`PageScroll`).
- **One agent is six tabs: Home, Channels, Memory, Connectors, Scheduled, Settings** (`AGENT_TABS`; ids and addresses stay `chats`, `tools`). A page below a tab is a deep page drawn with `AgentDeepPage`, never with its own breadcrumb. An agent without a server is `RemoteAgentScreen`, and nothing on its page calls a box.
- **Approvals live on the agent's Home, and each has its own page** at `#/<org>/<agent>/approvals/<id>`, the link chat will carry; opening it answers nothing, and a signed-out visitor lands back on it after signing in. One read per box and one timer per read (`useSharedPoll`); a count shows only from a read that worked.
- **Shared building blocks, one copy each**: `PageHeader`, `Group`, `Item`, `RoundButton`, `StateBlock`, `ErrorState`, `RowsSkeleton` and `FocusFrame` in `components/ui/`; `Modal`, `ConfirmModal`, `DeleteMenu` and `useSave` (`SaveField.tsx`) in `components/`; `useBoxQuery` in `lib/queries.ts`; the client's `read.ts`. Sizes come from `ui/sizes.ts`.
- **One permission language** (`lib/permission-words.ts`, `PermissionControl`): Read, Write, Delete; Allow, Ask, Block. Block is `deny` on the policy API: convert with `accessOfChoice`/`choiceOfAccess`.
- **A page, not a modal**: a modal only for a confirmation or a short form of 1 to 3 fields; a setup flow is a focus page.
- **States:** every load error is an `ErrorState` with Retry, every list loads as `RowsSkeleton`, an empty list says one sentence and offers one action. **An agent page never waits behind the full-screen loader for the box.**
- **The page ships before the boxes update, so it must keep talking to older daemons.** Gate a feature that needs a newer daemon with `olderThan` (`api/version.ts`); an unknown version never hides a feature.
- **Plain words first on every page; technical facts show for everyone** (no switch since 2026-12-03).
- **Dark by default, light by choice (`lib/scheme-store.ts`). Every colour comes from the kit palette via `lib/theme.tsx`**; no hand-picked hex. **No CSS classes** outside the web terminal. **Fonts: Calibre only**, no monospace anywhere outside the web terminal. Text uses the kit sizes directly. Popups, menus, tooltips, tabs and pills are the kit's (0.1.0-beta.30, A2UI names).
- **Phone notifications, Android first** (`lib/phone-push.ts`, `docs/PHONE-NOTIFICATIONS.md`): only on Android with the native module present (the web and an older dev client never load `expo-notifications`), asked once 4 s after the signed-in page shows, unregistered at sign-out, and a tap opens only a `https://metro.box/#/<org id>/<agent id>/approvals/<id>` link. **`google-services.json` is never committed** and stays out of the runtime fingerprint.
- **Enrollment is automatic from the page** (`lib/auto-enroll.ts`): only for an organization admin and only when the box answers `sync.enrolled` exactly `false`.
- **A sign-in tab opens synchronously on the click** on the web (`inNewTab`); a `window.open` after an `await` is popup-blocked.
- **`public/favicon.ico` must stay**, next to the two SVG icons.
- The phone app is a release build following `main`, beside a dev client (`docs/rules/APP.md`).

## Deploy and operations

- **Merging to `main` deploys api.metro.box, mcp.metro.box and gateway.metro.box on the Infomaniak server in Geneva** (since 2026-12-17, `docs/INFOMANIAK.md`, `deploy/infomaniak/`): `.github/workflows/infomaniak.yml` builds the images to GHCR, and the server's `metro-update.timer` takes the new commit within a minute and runs `deploy.sh`: the migration, then api's other slot (one api runs at a time: it keeps enrollment tickets and the agent requests it has seen in memory), then each copy of mcp and gateway, each healthy before the next; a failure stops there and is not retried. **Last, it removes the older api, mcp and gateway images, keeping the deployed one, the 2 newest others and `latest`**: Docker keeps images in `/var/lib/containerd` on the 48 GB system disk, not in `/srv`, and 244 old images had filled it to 95% by 2026-12-19. Do not merge unfinished work. Land via PR (squash merge). Postgres is on PlanetScale in Frankfurt since 2026-12-15, through its PgBouncer. Secrets are one env file per service in `/etc/metro` (root:deploy 640): `DATABASE_URL`, `METRO_CONNECTORS_KEY` and the sign-in secrets (`METRO_AUTH_SIGNING_KEY`, the Google and Microsoft OAuth clients, `OPERATOR_USER_ID`). The migration runs before mcp and gateway start, so they may use a new column in the same deploy.
- **Fly is the way back until 2026-12-24** (apps `metro`, `metro-mcp`, `metro-gateway`, scaled to zero on 2026-12-17; a box keeps its open connections across a DNS change, so its daemon is restarted after one): Fly's GitHub deploys of `metro` are off and `mcp.yml` and `gateway.yml` deploy only by hand. Going back is the old DNS records in `docs/INFOMANIAK.md` (step 6) and the apps scaled up again (api 1, mcp 2, gateway 2).
- The app deploys to Netlify as the Expo web export (the root `netlify.toml`); merging to `main` switches metro.box.
- **Every agent with a server runs on the Geneva server since 2026-12-18**, one gVisor sandbox each (`docs/INFOMANIAK.md`, `deploy/agent/`); no agent is on EC2 any more. The sandbox runs `metro serve` under systemd (`metro service install`). `systemctl stop metro` keeps it stopped; `metro stop` alone is restarted by the service. The unit runs as `User=metro` (see Three users on every box). On the server (SSH with keys only), an agent's container is `agent-<name>` and its `/var/lib/metro` is `/srv/agents/<name>/metro` (`deploy/infomaniak/README.md`, Agents).
- **One public address per agent, from the Geneva server's Caddy**: `deploy/agent/agent.sh` gives each agent `https://<node>.agents.metro.box`, writes its Caddy site file and hands the address to the sandbox, whose first boot passes it to `metro service install --public-url`. The daemon names itself with it (`METRO_PUBLIC_URL`, `publicBaseUrl` in `files/attach-serve.ts`) in upload commands, attachment links and webhook and Threema callback urls.
- After a daemon update the watcher restarts the session only when what it loaded changed (see Claude Code on the box); the runner reconnects to `/mcp` by itself either way. A connector change needs nothing on the box: mcp.metro.box serves it at the agent's next call.
- **Deleting an agent with a server only removes its row** (2026-12-18, `apps/api/src/deletion.ts`): an admin, and the POST must carry the name the dialog shows (the name, else the host, else the id). Nothing outside Metro is touched: the sandbox keeps running until it is stopped on the server. The operator may delete one for another organization through the same check. Details: `docs/rules/HTTP-API.md`, Deleting an agent.

## Removed: do not resurrect

**The full list is `docs/rules/REMOVED.md`.** Search it before adding a file, a route, a table, an env var, a tool, a command or a page, and do not bring back anything listed there. The main ones:

- `history.jsonl` or any on-disk bus journal or outbox; claims and the old Monitor dashboard routes.
- Every env bearer (`METRO_MCP_HTTP_TOKEN`), a hosted mode or hosted daemon, the hosted vault, and a plaintext credential table on metro.box.
- The connector path through the box (credential delivery, sync, the relay, per-connector servers), local connectors and the Claude Code plugin.
- The box's own model setup, Claude logins and Claude Code install; the `cli` runner and `metro claude`; the separate voice brain.
- A Linux daemon running as root.
- Chat answers to approvals, the approvers and stored channel approvals.
- WorkOS, login links and the wallet sign-in; the LINE, Gmail and Outlook stations; the box's own skills, memory, memory copy and memory job; the secrets vault.
- AWS servers and Tailscale (2026-12-18: every agent runs on the Geneva server behind its Caddy): Launch on AWS, resize and disk growth, the CloudWatch charts and the daemon's CloudWatch sender, the machine's Insights tab, connected AWS accounts, the AWS part of Delete, `sigv4`, Tailscale Funnel and every Tailscale check, the `.node` name file; and the `METRO_SESSIONS_AGENTS` switch.

## Working discipline

- **Verify, then act.** Confirm claims against the code before changing or asserting them. Many "obvious" facts here have load-bearing exceptions; `docs/HISTORY.md` holds the reasons.
- Do not call code dead without an `rg` proving zero references, including exports maps and the station registry.
- Branch off `main`, open a PR, land via PR. Run `bun run smoke` after a layout change.
- **Keep this file under 150,000 characters.** Detail about one area goes in that area's file in `docs/rules/`; this file keeps what every change must know and one short list of essentials per area.
