# One runtime per subscription (plan, 2026-12-19)

Status: plan, nothing built. Less, 2026-12-19: "I think we should use antigravity / Gemini SDK
when using Gemini sub, Agent SDK from OpenAI when we are using OpenAI sub, and Agent SDK from
Claude when using Claude subscription." Less chose to run tests first and write this page before
any build.

Today every model runs inside Claude Code (the Claude Agent SDK, `packages/sdk-runner`), and
gateway.metro.box translates its requests for each provider. This page measures what changes if a
ChatGPT plan runs inside Codex and a Google AI Pro plan runs inside Google's Antigravity CLI, and
proposes how to build it.

## Why

- **Gemini never worked through Metro.** Every call since the account was connected on 2026-12-01
  was answered 429 `RESOURCE_EXHAUSTED`, on every model, with no reason code (12 calls, none
  answered). Google refuses a request whose system prompt is not
  Antigravity's own, whatever the quota says
  (https://github.com/can1357/oh-my-pi/issues/19388 isolated it to that one field). Metro sends
  Claude Code's system prompt, so it can never pass. Google's own CLI, on the same account, works.
- **Continue with ChatGPT caches badly through Metro**: 10 to 13% of Lisa's input read from the
  cache, against 58 to 94% on the code sign-in connections (`docs/rules/MODELS.md`).
- **Claude subscriptions already run in their own runtime.** Nothing changes for them.

## What was measured (2026-12-19, Less's Mac, Less's own logins)

Antigravity CLI 1.6.0 (`agy`), model `gemini-4-neon-low`, the Google account Metro's connection
uses (Google AI Pro). Each run is a new conversation in an empty folder, prompt "Reply with
exactly: ok" unless said otherwise.

| Test | Result | Input tokens |
| --- | --- | --- |
| A. Tiny prompt | answered in 6.4 s | 13,781 (agy's own system prompt and tools) |
| B. Metro's rules (`METRO.md` and the chat rules, 13 KB) in the message | answered in 6.1 s | 16,886 |
| C. The same rules as a rules file in the folder | answered, but the file was not read in print mode | 13,775 |
| D. B plus 90 KB more text in the message | answered in 7 s | 41,193 |
| E. B plus a test MCP server with 20 tools | called the tool and answered with its result, 16 s | 21,138, plus 29,436 read from the cache |
| F. A long answer in `--output-format stream-json` | the text arrives as `text_delta` events, 108 events between 5.2 s and 8.7 s | |
| G. A second turn (`--conversation <id>`) | remembered the first turn | 19,204, of which 14,832 (77%) from the cache |

The runner pins Codex 0.180.0 for GPT-6.3 Astra's native `persistent` turn effort. Select Persistent in the ChatGPT effort menu for a task of up to 24 hours. Persistent is an instruction to the model for one turn: Codex starts nothing by itself when the model ends that turn early with work left. So when a persistent turn ends well and nothing waits, Metro asks the agent once more in the same reply to go on or to answer `No response requested.`, which is not shown (`codex-check.ts`). It asks again only after a check in which the agent used a tool, 20 times at most per reply, and never after a stop or an error. A persistent reply may run 24 hours (`LIVE_MAX_MS`), any other 8. Codex keeps effort across turns, so when no route effort is configured Metro sends Astra's explicit `low` default to leave Persistent mode.

Codex's own persistent text asks the model to keep its turn open, and Codex tells it not to start subagents unless asked. Both keep a chat busy, so `CODEX_CHAT_RULES` (`chat-rules.ts`) asks for the opposite: long work goes to background workers with `worker_start`, the turn ends, and each report starts a new turn. These are instructions, so the model may still do long work in its main turn.

Codex CLI 0.177.1 (`codex`):

| Test | Result |
| --- | --- |
| H. No login, a custom provider pointing at a fake gateway on the Mac | Codex sent `POST /v1/responses` with Metro's `x-metro-key` header, no `Authorization`, its own `prompt_cache_key` and its own headers (`originator`, `session-id`, `x-codex-*`), and finished with the fake answer. It warned that it has no model metadata for a custom provider (the context window must then be set in its config). |
| I. Two turns with Less's ChatGPT login, Metro's rules in the first | Turn 1: 11,136 of 18,099 input tokens from the cache (62%: Codex's own system prompt is shared across conversations). Turn 2: 18,096 of its 18,122 new tokens from the cache (99.9%). |
| J. A long answer with `codex exec --json` | **No streaming**: the whole answer came as one event after 7.9 s. Codex's IDE protocol (`codex app-server`, JSON-RPC) is documented to stream text deltas; not tested yet. |

Not measured: tool approvals, workers, compaction, session files, anything on a Linux box.

## What stays the same

- **The daemon and the page do not change.** `metro chat` stays the one program the daemon starts
  for a chat, and every runtime writes the same chat lines it writes today (`TurnEvent` in
  `@metro-labs/core/chat`: `part`, `delta`, `done`, plus `took`, `idle`, `workers`). The streams,
  the kept sessions, the queue and the page read them as now.
- **Metro's tools, policies and approvals** stay where they are: the daemon's `metro` MCP server
  and mcp.metro.box. Both runtimes take MCP servers over HTTP with headers, so they reach the
  box's `/mcp` on the machine itself with the agent key, like the Agent SDK runner.
- **Skills and memory** come from mcp.metro.box's tools, so every runtime has them.
- **No runner switch comes back** (`docs/rules/REMOVED.md`): the provider of the chat's model picks
  the runtime, nothing else.

## Design

### Which runtime runs a session

- A `codex` connection's model runs in Codex. A `gemini` connection's model runs in Antigravity.
  Every other provider (Anthropic, a Claude subscription, Bedrock, OpenRouter, Routeway) stays in
  Claude Code, as today, whatever model it serves.
- The runtime is fixed when a session starts. A switch to a model of another runtime in the same
  chat ends the session and starts one in the other runtime, given the chat's visible messages
  (text and tool names, read from api.metro.box) as its first message. A switch inside the same
  runtime stays live, as today.
- A route's fallbacks only cross to a model of the same runtime (another ChatGPT connection can
  take over from a used-up one; a Claude model cannot take over from Codex mid-session).

### Codex (step 1)

- **Driven through `codex app-server`**, not `codex exec`, because only the first streams text
  (test J). `metro chat` translates its items (agent message deltas, reasoning, MCP tool calls,
  commands, file changes) into chat parts.
- **No ChatGPT login on the box** (test H). Codex's config on the box names one provider whose
  address is the daemon's `/gateway` on the machine itself, with the agent key as a header. The
  daemon relays to a new route on gateway.metro.box, `POST /v1/responses`, with its MCP token, like
  `/v1/messages` today. The gateway adds the connection's credential and sends the request **as
  Codex wrote it, apart from the credential** (like the Anthropic route): to
  `https://chatgpt.com/backend-api/codex/responses` for a code sign-in connection, to
  `https://api.openai.com/v1/responses` for Continue with ChatGPT. One `model_calls` row per
  attempt and the usage holds work as today (usage from `response.completed`).
- **Metro's rules** go in Codex's developer instructions setting, never in place of Codex's own
  system prompt.
- **Effort** is the route's effort, passed as Codex's reasoning effort.
- **Approvals**: Codex runs with no prompts of its own (its approval policy `never`, its sandbox
  limited to the agent's home); Metro's policies still ask through the daemon and mcp.metro.box.
- **Sessions in Metro's database** (`docs/SESSIONS-IN-DB.md`): Codex writes one JSONL file per
  conversation under `~/.codex/sessions`; it is saved and fetched like Claude Code's.

### Antigravity (step 2, after the login question)

- **Driven through `agy` with `--input-format stream-json --output-format stream-json`** (or its
  `acp` server): it streams (test F), keeps a conversation across turns (test G), takes MCP
  servers (test E) and an effort (`--effort`).
- **Metro's rules never go in the system prompt.** That is exactly what Google refuses. They go
  where Google's own client expects a user's instructions: its rules file (`GEMINI.md` in the
  agent's `~/.gemini`), which test C did not prove is read in print mode, else the first message
  of a session (test B worked).
- **The login is the open question.** agy needs a Google login to start, and it would live in the
  agent's home, where the agent can read and copy the refresh token: the 2026-09-25 incident that
  made the three users on every box (`docs/rules/BOX-USERS.md`). agy has an undocumented internal
  option, `--cloud_code_endpoint`, which may let it send its calls through gateway.metro.box with
  no login on the box. Step 2 starts by testing that. If it fails, the choice goes to Less: the
  login on the box, knowing the agent can take it, or no Gemini plan.
- **Google's terms**: a Google AI Pro plan is for one person in Google's own apps. Running it as
  an organization's server agent stays outside them, even in Google's own CLI, and Google
  suspends accounts for it. The page's `RISK_NOTE` stays.
- agy updates itself; the box must pin its version like the Agent SDK (one number in one place).
  It is about 300 MB per box.

### What the new runtimes lack at first

- **Background workers** and their posts (Claude Code's Agent tool and `WorkBook`).
- **Claude Code's own permission prompts** relayed to the page; the new runtimes run without
  prompts of their own.
- **Metro's compaction policy**: each runtime compacts by itself.
- **Live activity** on the agent's page, **voice calls**, and **the agent's main session** (channel
  messages): all stay on Claude Code. Step 3 may move the main session once chats prove the
  runtimes.

## Steps

1. **Codex in metro.box chats**: `codex app-server` in `metro chat`, the `/v1/responses` relay on
   the box and gateway.metro.box, Codex sessions in Metro's database. First on one agent, then
   compare its cache share, first-token time and failures with the same agent's Claude Code
   chats over a week (`model_calls`).
2. **Antigravity in metro.box chats**: first the `--cloud_code_endpoint` test, then Less's choice
   on the login, then the build.
3. **The main session** on the native runtimes, only if steps 1 and 2 prove them.

## Rules this changes

- `CLAUDE.md`, The Agent SDK runner, says it is "the only runner since 2026-10-15". It becomes the
  only runner for every provider but `codex` and `gemini`, and those two run in chats only.
- `docs/rules/MODELS.md`: Gemini stops presenting as Antigravity's app on the chat path (the
  request comes from Google's own CLI); the gateway's Gemini translation stays for nothing else
  and can go once step 2 ships (removed on 2026-12-20: Google refuses Claude Code's requests).
- The box's runtime store installs two more programs, each pinned.

## Decisions (Less, 2026-12-19)

1. **Gemini's login**: decided after the `--cloud_code_endpoint` test. If agy cannot work without
   a login on the box, the choice goes back to Less with the result. The test found no way (agy
   refuses the flag), and Less chose "Allow the login on the box"; `docs/RUNNER-SANDBOXES.md` puts
   it in the agent's runner sandbox, out of the agent's reach.
2. **A switch across runtimes** in one chat starts a new session given the chat's visible
   messages: good enough.
3. **Emma tries Codex in chats first** (most of the organization's ChatGPT calls, so a week gives
   clear numbers).
