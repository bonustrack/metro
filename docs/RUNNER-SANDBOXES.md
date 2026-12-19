# Runners in their own sandbox (plan, 2026-12-19)

Status: plan, measured, nothing built. Follows `docs/NATIVE-RUNTIMES.md` (one runtime per
subscription) and is steps 8 and 9 of `docs/HOSTED-SESSIONS.md` (computers, then sandboxes for
sessions), fitted to the one Geneva server of `docs/INFOMANIAK.md`.

## What Less asked (2026-12-19)

- The runners (Claude Code, Codex, Antigravity's `agy`) leave the agent's sandbox. They run in
  another gVisor sandbox, built once with every SDK and CLI.
- The agent's sandbox becomes "like an MCP": a computer the runner uses.
- "The runner should have only bash access to the server agent gVisor, not in the runner env
  directly": every command runs in the agent's sandbox, never where the runner runs.

## Why

- **Logins out of the agent's reach.** Antigravity works with the Google subscription only inside
  `agy`, which needs a Google login on disk (`docs/NATIVE-RUNTIMES.md`). On the agent's box, the
  agent's shell could copy it, the way an agent sent mail with a token it found on 2026-09-25
  (`docs/rules/BOX-USERS.md`). In a runner sandbox whose own tools are off, nothing the model runs
  can read it.
- **One image, updated once**, instead of a runtime store on every box.
- **The native runtimes need a home.** Claude Code, Codex and `agy` are 300 to 450 MB each;
  one shared copy serves every agent.

## What was measured (2026-12-19)

### Each runtime can turn its own tools off (Less's Mac, Less's logins)

A small test computer (an MCP server with `bash`, `read_file`, `write_file` and `edit_file`) and
the same task: run `uname -s && pwd`, write the result to a file, read it back.

| Runtime | Settings | Result |
| --- | --- | --- |
| Claude Code 2.1.332 | `--tools ""`, `--strict-mcp-config`, the computer allowed | only the 4 computer tools offered; 3 computer calls, 2.7 s |
| Codex 0.177.1 | features `shell_tool` and `unified_exec` off, `-s read-only`, `approval_policy="never"`, the computer server's `default_tools_approval_mode="approve"`, its own MCP servers off | 3 computer calls; 41,692 of 43,843 input tokens cached |
| `agy` 1.6.0 | a custom agent (`.agents/agents/<name>.md`) with `mainAgent: true`, `inheritMcp: true`, `tools: []` and no body | asked to use "your terminal" and "your file tools", it used only the computer; input 6,742 tokens instead of about 13,800 |

What the test showed beyond the table:

- **Codex keeps its patch tool** with a real model (the model metadata adds it; no switch removes
  it). `-s read-only` refuses every patch, so it can write nothing where it runs, and the model
  moves to the computer. Without the approval setting, Codex refuses every computer call in
  `codex exec`.
- **Codex reads the user's own MCP servers and plugins** from its home: the runner gives it a
  clean `CODEX_HOME`.
- **`agy` keeps Antigravity's own system prompt** with an empty custom agent, and Google answered.
  Text in the custom agent's body would change the system prompt, which Google refuses
  (`docs/rules/MODELS.md`): Metro's rules go in the first message, never there.
- **Claude Code's `--tools ""` also removes the `Agent` tool**, so workers need their own check.

### gVisor on the Geneva server (test containers, `runsc-agent` as the agents use)

| | Memory charged to the sandbox |
| --- | --- |
| An empty sandbox | 12 MB (22 MB with its share of files) |
| + 1 Claude Code waiting on the model | + 49 MB |
| + a second Claude Code in the same sandbox | + 43 MB |
| 1 Claude Code in a second sandbox | 61 MB in all |
| 1 Codex waiting on the model | 69 MB in all |

- The programs themselves (about 400 MB for Claude Code, 430 MB for Codex) are mapped from the
  image's files and shared by every sandbox started from it: the second sandbox's Claude Code
  showed half the first one's share.
- **A computer call from one sandbox to another took 1.3 ms** (a file read, p50 of 200) and
  **11.5 ms for `bash`** (starting a shell inside gVisor costs about 10 ms).
- `agy` was not measured there: it needs a login to start a turn, and none went on the server.
- What it means: a sandbox per agent costs about 12 MB more each, 85 MB for 7 agents. One sandbox
  for every runner would save that and put every organization's Google login in one place.

## Design

```
agent sandbox (gVisor, today's box)            runner sandbox (gVisor, one per agent)
  metro daemon: channels, trains, approvals      Claude Code, Codex, agy: one image
  /mcp: metro tools + computer tools    <------  their own shell and file tools off
    (bash, files) run as the agent user          agy's Google login, nothing else
  the agent's files (/home/agent)                the transcripts of its sessions
        |                                                |
        +--------- gateway.metro.box, mcp.metro.box -----+
```

1. **The computer is the daemon's own `/mcp`**: `bash`, `read_file`, `write_file` and `edit_file`,
   run as the agent user through `asUser` (`agent-user/user.ts`), like everything the agent does
   today. No new process in the agent's sandbox.
2. **One runner sandbox per agent**, from one runner image (Claude Code from the pinned Agent SDK
   as today, Codex, `agy`), started on the host beside the agent (`deploy/agent/agent.sh`).
3. **It reaches only its agent's daemon** (metro tools, computer tools, the model relay) and, for
   `agy`, Google's endpoints. No other internet.
4. **Credentials**: Claude Code and Codex hold none (the box relays to gateway.metro.box, which
   holds the accounts, `docs/GATEWAY-SERVER.md`); the runner reaches its daemon with a key of its
   own. `agy`'s Google login lives only in the runner sandbox.
5. **Each runtime's own tools are off** with the settings measured above, and the guard stays.
6. **What moves, in order**: metro.box chats (`metro chat`, already one process per message), then
   the main session (`metro agent` and the session watcher), then the memory routine. Channels,
   trains and voice calls stay in the agent's sandbox.

## Open questions

1. **Workers**: Claude Code's subagents with the tools off, using the computer (to test).
2. **Transcripts**: they live in the runner sandbox; the session saver (`apps/daemon/src/sessions/`)
   reads the agent's home today, so it must read them from there or receive them.
3. **Who starts the runner sandbox**: started with the agent on the host (simple, static), or a
   host manager per session (`docs/HOSTED-SESSIONS.md`). Recommendation: per agent first.

## Steps (each ships alone)

1. **Computer tools on the daemon's `/mcp`**, run as the agent, off until a runner uses them.
2. **The runner image and one runner sandbox per agent**, reaching only its daemon (and Google).
3. **metro.box chats with Claude Code in the runner sandbox**, tools off; Emma first.
4. **Codex for chats** (`docs/NATIVE-RUNTIMES.md` step 1) in the runner sandbox, through the
   gateway's `/v1/responses`.
5. **`agy` for chats** (`docs/NATIVE-RUNTIMES.md` step 2) with the Google login in the runner
   sandbox.
6. **The main session and the memory routine** move; then `CLAUDE.md` changes (Claude Code no
   longer runs as the `agent` user on the box but in the runner sandbox).

## Decisions

1. **Gemini's login** (Less, 2026-12-19): "Allow the login on the box". With this plan, the box
   means the agent's runner sandbox, out of the agent's reach.
2. **The computer offers bash and file tools** (Less, 2026-12-19): `bash`, `read_file`,
   `write_file`, `edit_file`, all run in the agent's sandbox only; models edit far more reliably
   with an edit tool than with shell commands.
3. **One runner sandbox per agent** (Less, 2026-12-19, after the measurements): about 12 MB each,
   and each organization's logins stay apart.
4. **Step 1 starts once this page is merged** (Less, 2026-12-19).
