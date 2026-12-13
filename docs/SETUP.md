# Setup

What the agent's Claude Code session on a metro box looks like, and how it gets that way.
Since `0.1.0-beta.105` none of it is pasted or typed: the daemon and `metro agent` apply it,
and this page explains what they apply, how to check it, and what it costs. The session is
one Agent SDK conversation (`metro agent`), run with the Claude Code bundled with the SDK;
the box installs no Claude Code of its own, and the interactive `metro claude` session went
on 2026-10-15. Until 2026-10-14 a Claude Code plugin (`metro@metro`) carried the guard, the
standing rules and a connectors server; it is gone, and the daemon removes it from a box
once. Connectors are now two tools of the metro MCP server.

## What is applied, and by what

| Piece | Applied by | Where it lands |
| --- | --- | --- |
| Orchestrator-only guard on the main thread, and no skill or memory written on the server (every session and worker but the memory routine: writes into `~/.claude/skills`, `~/.claude/commands`, `CLAUDE.md` at home or in `~/.claude`, `~/.claude/rules` and Claude Code's memory folders are refused, naming `skill_save` and `memory`) | the daemon, at boot: a `PreToolUse` hook running the CLI's `hooks/guard.mjs` | `~/.claude/settings.json`, so every Claude Code session of the agent |
| Standing rules | `metro agent`, at every start, from the daemon's `GET /mcp/rules` (mcp.metro.box's text, else the CLI's `skills/METRO.md`) | the session's system prompt; a Claude Code started by hand as the agent gets the CLI's copy from a `SessionStart` hook (`hooks/session-start.mjs`) in `~/.claude/settings.json` |
| The `stage` and `memory` skills | mcp.metro.box, from the CLI's `skills/STAGE.md` and `skills/MEMORY.md` | loaded with the metro tool `skill` when the agent needs one, shown read only on the agent's Skills page |
| The daily memory routine | the daemon, at boot, switchable on the Harness page | the agent's crontab, shown as `memory-routine` on the Scheduled page |
| The `worker` subagent | the daemon, at boot | `~/.claude/agents/worker.md` |
| Privacy settings | the daemon, at boot, switchable on the Harness page | `~/.claude/settings.json` |
| Transcript retention (kept 36500 days) | the daemon, at boot, privacy on or off | `~/.claude/settings.json` |
| The metro MCP server (with the connector tools `tool_search` and `tool_call`), chat messages, the model route | `metro agent`, at every start | the session only |
| The session itself | the daemon, running `metro agent` in a tmux session named `metro` | the Terminal tab |

The hooks ship inside the CLI package, and the hook entries point at the installed CLI, so
they move with `metro update`. Metro's own rules and skills ship there too, and mcp.metro.box
serves them (`docs/SKILLS-OVER-MCP.md`). A box needs nothing but `metro service install`, and a box
launched from metro.box needs nothing at all.

## Orchestrator-only main thread

An agent connected to metro is holding real conversations while it works, and inbound
messages are only noticed between tool calls. A main thread that greps, builds and reads
files is busy, and a busy one does not see a message for minutes. The guard enforces the
split in the harness: the main thread receives, acknowledges, delegates and relays;
subagents do the work.

The guard is a `PreToolUse` hook in `~/.claude/settings.json`, written in Node so it has no
`jq` to fail open on. On the main thread it allows:

| Tool | Why it stays |
| --- | --- |
| `Agent`, `Workflow` | Delegation. The whole point, and the only way back if you break something. |
| `mcp__metro__*` except `mcp__metro__tool_call` | Talking to the outside world through the metro tools, and finding a connector tool (`mcp__metro__tool_search`). A connector call (`mcp__metro__tool_call`, or any other MCP tool) is work, so a worker runs it. |
| `ToolSearch` | Loads schemas for deferred tools. Without it the metro tools cannot be called at all. |
| `Skill`, `ScheduleWakeup`, `Monitor`, `Cron*`, `Task*` | Scheduling and tracking. They coordinate work rather than perform it. |
| `Read`, raster images only | So a screenshot someone sends can be looked at directly. `.svg` and `.pdf` are text underneath, so they stay denied. |

Everything else on the main thread is denied with a reason that says to delegate: `Bash`,
`Write`, `Edit`, `Grep`, `Glob`, `WebFetch`, `Read` of any text file. `Agent` with an explicit
`run_in_background: false` is denied too, because a foreground subagent blinds the main
thread to chat until it returns.

Denied everywhere, main thread and subagents alike: `AskUserQuestion`, `ExitPlanMode`,
`EnterPlanMode`. Nobody watches the terminal around the clock, so a blocking prompt is an
indefinite stall. The rules tell the agent to ask over chat instead and keep working.

Subagents are recognised by the `agent_id` their hook payloads carry; main-thread payloads
omit it. A payload that does not parse is denied, never allowed.

**The guard is on for every Claude Code session of the user the daemon sets up**, with no
switch. A daemon on a personal machine writes the hooks into that user's settings too, and its
Claude Code sessions get the guard; that is the trade-off chosen for boxes never sitting half
configured. The daily memory routine (`METRO_SESSION=memory`) is the one session the hooks
stand aside for.

### The worker

`worker` is not a built-in subagent type; the daemon writes it to `~/.claude/agents/worker.md`
at boot when it is missing. It has full tool access and maximum effort, works to completion,
never calls a blocking tool, and reports to the orchestrator with evidence. When a new metro
release changes the text, the daemon replaces a copy that metro wrote and nobody edited. A
copy edited on the box is never touched, so edits stick.

### The standing rules

The rules (the CLI's `skills/METRO.md`): read `addressed` before answering, react first,
delegate everything that is work, never wait on the terminal, report like a relay, keep going.
mcp.metro.box serves them (`metro/rules`), and `metro agent` puts them in the session's system
prompt at every start, so they survive compaction; when mcp.metro.box cannot answer, the
installed CLI's copy is used. They are not edited on the box: Claude Code's own skills are off
since 2026-12-05, so a folder in `~/.claude/skills` is ignored and never touched.

### The Stage skill

`stage` tells the agent how to use Stage channels (XMTP groups) with the metro tools: create a
channel, rename it, add or remove members, set labels and assignees, and send, reply, react,
delete and read messages. It is one of Metro's own skills, read only: mcp.metro.box gives it
to every agent and the agent loads it with the metro tool `skill` when it needs it. It only
works when the agent has an XMTP account, and it says so.

### The memory skill and the daily memory routine

`memory` describes how the agent keeps its long-term memory, in the
layout of Instinct (https://supermemory.ai/blog/reverse-engineering-instinct-memory/):
`entities/people`, `entities/orgs`, `knowledge/facts`, `knowledge/preferences`,
`knowledge/decisions`, `comms/phone`, `timeline/daily`, `timeline/weekly`, `workstreams/active`
and `workstreams/completed`, with `MEMORY.md` as the index. Metro keeps the notes on
metro.box, and the agent reads and writes them only with Metro's `memory` tool, served by
mcp.metro.box (`docs/MEMORY-OVER-MCP.md`; the box kept a read-only copy until 2026-12-06). It also sets
the note format (frontmatter, one subject per file, dated bullets, `[[links]]`), the rules (no
secrets, nothing from WhatsApp or Telegram feeds, never delete or rewrite a note, the owner's own
rules win, an index under 200 lines) and the routine. It is one of Metro's own skills, read
only, served by mcp.metro.box like `stage`.

Twice a day, at 00:00 and 12:00, the agent's crontab runs `~/.metro/bin/memory-routine`, a
launcher the daemon writes, which runs `metro memory`. The job is always named `memory-routine`.
That command stops while Metro has not set up the agent's memory, then asks Metro for the
sessions active since its last successful run (the `sessions` tool). When there are none, or Metro
cannot answer, it stops and uses no tokens. Otherwise it loads Metro's `memory` skill with the `skill` tool through the daemon (a failed load
skips the run with the reason), then runs Claude Code once, headless (`claude -p`, the Claude Code
bundled with the Agent SDK, Claude Code's own skills off), on the box's model route, with the box's
system prompt and the skill in its prompt. Claude Code follows the skill and files the day into memory, then
writes or adds to the daily note and, when it is missing, last week's weekly note. That run's only
MCP server is the daemon's `/mcp/memory`, with the `memory` and `sessions` tools and nothing else, and it runs
with `METRO_SESSION=memory`, so metro's hooks stand aside and it never takes
the chat session's place. It saves no transcript.
It reads the sessions from Metro with `sessions`, never from disk: it has no built-in tool at all
(`--tools ""`, `--permission-mode dontAsk`), so no file access, no shell, no network, no
subagents. After a good run, the routine moves the workstream notes marked `completed`, `parked`
or `abandoned` to `workstreams/completed/` and fixes their lines in `MEMORY.md`, through the
memory tools. It reads at most the last two
days. A lock keeps one run at a time, and a run is stopped after 50 minutes. Its output goes
to `~/.metro/memory-routine.log`, which the Scheduled page shows, with Run now. The time is the
box's own clock, which is UTC on a box Metro launched.

The switch is **Daily memory** on the Harness page (`memoryRoutine` in `claude-setup.json`, on
unless switched off). Off removes the cron line. A box keeps one memory job: an agent cron job
with `memory` in its name, like an older `memory-upkeep`, is replaced by `memory-routine` and
stays in the crontab as a `# replaced by memory-routine: ` comment, which Off turns back into
the job. A cron line with `memory` only further in its command (run through a shell, a lock or
`claude -p`) and a timer with `memory` in its name or command are kept instead, and the default
job is not added, so memory is never kept twice. The Harness page names that job.

### Local scheduled work in the Agent SDK session

`metro task submit <routine> <prompt-file>` durably submits a stored task for the current
UTC hour. Use `--slot <UTC ISO timestamp>` for another schedule's exact firing time. A
routine ID is a lowercase letter followed by at most 63 lowercase letters, digits or
hyphens. The same routine and slot with the same prompt return the same receipt; a different
prompt at that key is refused. Exit zero means accepted on disk, not delivered or completed.
`--dry-run` checks the submission without creating a queue, receipt, session or timer.

Run the command from the agent's existing user cron or timer, with the normal CLI and Bun
on its PATH. For example, after storing an owner-approved prompt at `/home/agent/bin/check.md`:

```cron
0 * * * * /home/agent/bin/check-routine /home/agent/bin/check.md >> /home/agent/logs/check-routine.log 2>&1
```

The launcher runs `metro task submit check-routine "$1"`. On a managed Linux box whose
PATH does not contain `metro`, use `node /var/lib/metro/.npm-global/lib/node_modules/@stage-labs/metro/dist/cli.js task submit check-routine "$1"` instead, as the existing memory launcher uses the installed CLI's absolute path.
This is an example, not an installed default. The Scheduled page discovers the existing
cron line, prompt and log as before. This changes neither the separate memory routine nor
any existing job's cadence.
Cron submits while the SDK is offline but does not start it, bypass a Harness Stop, take its
MCP slot, change its model or permissions, or wake a machine that is powered off. Missed
whole-machine ticks are not backfilled; the first later firing is the next check. Queued
slots of one routine coalesce to the newest before admission, rather than replaying every
missed hour.

The existing SDK runner polls every five seconds and uses its ordinary bounded input
admission. Inputs have the pinned SDK's `task-notification` / `scheduled-trigger` origin,
never a fabricated person or channel. Local account ownership authenticates the producer;
it does not attest human authorship or approve the prompt. The worker must verify the
original owner request and later pauses, retain the original task owner, avoid duplicate
work and uncertain side effects, and obey the existing tool policy.

`metro task status [routine]` reads receipts without exposing prompts or creating files.
The queue lives beside `agent-session.json`, under `automation` (also when
`METRO_RUNNER_STATE` selects an isolated state path). It uses a private, bounded native
SQLite store, not a journal of channel messages. Prompts are at most 64 KiB in UTF-8 and
128 KiB plus two quote bytes when JSON encoded, leaving room for the host envelope within
normal input admission. At most 512 requests are retained, and submissions older than
seven days or more than five minutes ahead are refused. Settled records stay at least seven days; unresolved work is never evicted to make
room. A full, corrupt or insecure store fails visibly rather than silently dropping work.

A durable dispatch fence is saved before yielding an input to the SDK. Only work never
dispatched can be replayed automatically after restart. A crash after that fence, even just
before actual delivery, is uncertain and requires verification. The existing bounded task
recovery notices handle that obligation; the action prompt is not replayed. This does not
promise exactly-once external effects.

A successful main turn is only `awaiting-completion`: its background worker can still be
running. After the sweep finishes checking tasks and recording any dispatched workers'
claims, its worker records `metro task finish <delivery-uuid> <completion-token> completed`.
The SDK envelope supplies both values and an absolute command using the shipped entry,
so the worker can finish even when `metro` is not on its PATH. This finishes the sweep,
not every issue worker it resumed. A genuine sweep blocker uses `blocked` instead and holds later runs of the same
routine. After verifying the original worker, side effects and changed condition, a worker
can explicitly resolve the same token with `completed`; it must not use that receipt as
permission to replay an action. Completion is monotonic. Other routines and unrelated
workers do not inherit that block. Explicit Harness Stop cancels active runs and keeps the
session stopped; it does not clear an existing failed or interrupted hold. Queued files
never restart it.

## Privacy and data retention

On by default, switchable on the Harness page. The daemon merges into `~/.claude/settings.json`:

```json
{
  "env": {
    "DISABLE_TELEMETRY": "1",
    "DISABLE_ERROR_REPORTING": "1",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
    "CLAUDE_CODE_GB_DISK_CACHE_WHEN_TELEMETRY_OFF": "1"
  },
  "cleanupPeriodDays": 36500
}
```

Other keys in the file are kept, and a file that does not parse is left alone. Turning privacy
off removes exactly those four variables.

**Sessions are kept, privacy on or off.** `cleanupPeriodDays` is not a privacy setting: Claude
Code deletes every transcript older than that many days (30 when the key is missing), and on
2026-12-05 Less asked that no session be deleted on any agent. Claude Code refuses 0, so the
daemon writes 36500 (100 years). A missing value, a value Claude Code refuses, and the 7 Metro
itself wrote before 2026-12-05 become 36500; any other whole number of days is the owner's
choice and stays.

What stops leaving the machine: usage metrics, error reports and stack traces, session-quality
surveys, feature-flag fetches, and update checks. What does **not** stop: prompts, file
contents, command output, tool results and model responses still go to the model. That is the
product working, not telemetry, and no setting here changes it.

**Why the fourth variable.** Turning telemetry off also turns off feature-flag evaluation;
the fourth variable makes Claude Code read its local cache of flags instead. It was added
because the interactive `metro claude` session got chat through Claude Channels, a flag that
defaults to off. The Agent SDK session does not use Claude Channels: the runner turns metro's
channel notifications into messages itself, so chat no longer depends on any flag.

**Local disk.** Claude Code writes every transcript to `~/.claude/projects/` in plaintext,
tool results included, and with the retention above nothing sweeps them; `history.jsonl`, every
prompt ever typed, is not swept by anything either. Keep the volume encrypted and never sync the
directory anywhere. `claude project purge <path>` removes one project's traces.

## Live messages

On by default, switchable on the Harness page (`liveEvents` in `claude-setup.json`). Off, the
daemon stops pushing chat messages into the session at once, with no restart: nothing arrives
on its own, and messages that come in meanwhile are not delivered later. The agent keeps every
tool (send, react, read and the rest), and a permission prompt is answered on metro.box only,
since no answer from a chat can reach it.

## Check it

- **Harness page**: the Setup block lists the guard, the worker, the rules and the privacy
  settings, each green when in place.
- **Harness page**: Agent SDK activity shows the session's state, its workers and recent
  events.
- **Terminal tab**: the tmux session the daemon started shows `metro agent` running.
- **From chat**: send the agent a message. It should react, then answer. Ask it to run
  `echo hi`: the main thread is orchestrator-only, so it hands that to a worker.

## What it costs

The main thread cannot read a file, run a command, edit anything or fetch a page, ever,
including to fix this setup. Every piece of work is a delegation, every fact in a reply is a
worker's claim rather than something the orchestrator saw, and a task that would have been one
`grep` is now a round trip. What it buys is a thread that is never too busy to answer, which
for an agent whose job is to be in conversations is the better half of the deal.
