# Runners in their own sandbox (plan, 2026-12-19)

Status: plan, measured; step 1 built (2026-12-19, see Step 1 as built). Follows `docs/NATIVE-RUNTIMES.md` (one runtime per
subscription) and is steps 8 and 9 of `docs/HOSTED-SESSIONS.md` (computers, then sandboxes for
sessions), fitted to the one Geneva server of `docs/INFOMANIAK.md`.

## What Less asked (2026-12-19)

- The runners (Claude Code, Codex, Antigravity's `agy`) leave the agent's sandbox. They run in
  another gVisor sandbox, built once with every SDK and CLI.
- The agent's sandbox becomes "like an MCP": a computer the runner uses.
- "The runner should have only bash access to the server agent gVisor, not in the runner env
  directly": every command runs in the agent's sandbox, never where the runner runs.
- The move makes the agent faster, keeps the same freedom to run commands on the server, and
  loses no tool (see Faster, as free, no tool lost).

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
  metro daemon: channels, trains, approvals      runner service: turns in, lines out
  /mcp: metro tools + computer tools    <------  Claude Code, Codex, agy: one image
    (bash, files, jobs) run as the agent         their own machine tools off
  the agent's files (/home/agent)                agy's Google login, nothing else
        |                ------- turns ------->  the transcripts of its sessions
        +--------- gateway.metro.box, mcp.metro.box -----+
```

1. **The computer is the daemon's own `/mcp`**, run as the agent user through `asUser`
   (`agent-user/user.ts`), like everything the agent does today. No new process in the agent's
   sandbox. Its tools:
   - `bash`, which keeps the working folder between calls of one session, and background jobs
     (`run_in_background`, then `bash_output` and `bash_kill`), so a long video export works;
     `bash_output` can wait for new output, so the model does not ask again and again;
   - `read_file`, which returns images and PDFs as well as text, so the agent still sees
     screenshots and documents;
   - `write_file` and `edit_file`;
   - `glob` and `grep`, like Claude Code's own Glob and Grep;
   - `web_fetch`, which fetches a page from the agent's sandbox, since the runner sandbox has no
     internet;
   - `apply_patch` in Codex's own format, only for Codex sessions: its models are trained on it.

   The tools that only read (`read_file`, `glob`, `grep`, `bash_output`) carry MCP's
   `readOnlyHint`, so a runtime can run several at once.
2. **A runner service in the runner sandbox** takes turns from its agent's daemon and streams the
   reply lines back: today's `metro chat` line protocol, over the network instead of a pipe. The
   daemon sends a turn's files with it, since the runner cannot read the agent's home. It tells a
   session when one of its background jobs ends, and passes on the lines it watches, the way Claude
   Code's own background commands and its Monitor tool do. It keeps sessions warm (see Faster, as
   free, no tool lost).
3. **One runner sandbox per agent**, from one runner image (Claude Code from the pinned Agent SDK
   as today, Codex, `agy`), started on the host beside the agent (`deploy/agent/agent.sh`).
4. **One release moves everything**: the runner image is built with each CLI release and carries
   its version, so one number still moves the daemon, the computer tools and the runtimes.
5. **It reaches only its agent's daemon** (turns, metro tools, computer tools, the model relay)
   and, for `agy`, Google's endpoints. No other internet.
6. **Credentials**: Claude Code and Codex hold none (the box relays to gateway.metro.box, which
   holds the accounts, `docs/GATEWAY-SERVER.md`); the runner reaches its daemon with a key of its
   own. `agy`'s Google login lives only in the runner sandbox.
7. **Only the tools that touch the machine are off**: for Claude Code, Bash, Read, Write, Edit,
   Glob, Grep, NotebookEdit and WebFetch (an allow list through `--tools`), each replaced by a
   computer tool (see the table below); workers (`Agent`), the todo list and web search stay,
   because they need nothing on the machine. Codex keeps its plan tool and web search; `agy` keeps
   its pure tools once their registry names are known. The guard stays.
8. **What moves, one surface at a time**: metro.box chats first, then the main session (`metro
   agent` and the session watcher), then the memory routine. Channels, trains and voice calls stay
   in the agent's sandbox. There is no runner switch (`docs/rules/REMOVED.md`): a surface moves
   when it is proven, and its old path is removed then, never kept behind a setting.

## Faster, as free, no tool lost (Less, 2026-12-19)

"That migration should increase performance / speed, while still having as much flexibility to
run commands and stuff with the server, dont lose any tool."

**The rule**: every move is measured on real tasks, before and after: time to the first reply
line, time to the whole answer, model calls, tool calls and failed ones, input tokens, and the time
of a computer call (p50 and p95). A surface moves only if it is faster and every tool in the table
below works.

### Every tool the agent has today

| Today | After the move |
| --- | --- |
| Claude Code's Bash, its background commands, BashOutput, KillShell | `bash` with `run_in_background`, `bash_output` (which can wait), `bash_kill` |
| Read, with images and PDFs | `read_file` |
| Write, Edit | `write_file`, `edit_file` |
| Glob, Grep | `glob`, `grep` |
| WebFetch | `web_fetch`, fetched from the agent's sandbox |
| Monitor, and the notice when a background command ends | the runner service tells the session when a job ends and passes on the lines it watches |
| NotebookEdit | `edit_file` on the notebook's JSON: the one tool with no twin, added if an agent uses notebooks |
| Workers, the todo list, web search, skills, tool search | stay in the runner; workers get the computer tools too (open question 1) |
| Metro's tools, connectors (`tool_search`, `tool_call`), `skill`, `memory` | unchanged, from the daemon's `/mcp` |
| Codex's shell, `apply_patch`, `view_image` | `bash`, `apply_patch`, `read_file` |
| `agy`'s terminal and file tools | `bash` and the file tools |

### As free to run commands

- Every command runs in the agent's sandbox, as the agent, with its own `PATH`, its programs
  (ffmpeg, git, Python, Bun and the rest), its files, its crontab and its internet.
- Long work runs as a background job with no time limit. A process the agent detaches (`nohup`,
  `setsid`) keeps running after the call, as today (tested in step 1).
- The working folder carries from one call to the next, as in Claude Code's own Bash.

### Where the speed comes from

1. **Warm sessions.** The runner service keeps each session's runtime running between turns (a
   waiting Claude Code costs about 45 MB) and keeps one started ahead for the next new chat, so a
   message never waits for a runtime to start. Today a chat message starts a new `metro chat`
   unless the same person wrote in the last 10 minutes.
2. **Smaller prompts.** With its own machine tools off, a runtime sends fewer tool definitions on
   every model call: `agy` sent 6,742 input tokens instead of about 13,800. Fewer tokens give a
   faster first token. Claude Code and Codex are counted in step 2.
3. **No asking again and again.** A job's end reaches the session as an event, and `bash_output`
   can wait for new output, so the model spends no turns on polling.
4. **Reads at the same time.** Metro's runner already passes each tool's `readOnlyHint` to Claude
   Code (`packages/sdk-runner/src/tool-proxy.ts`), so Claude Code can run several reads at once,
   as it does its own Read, Glob and Grep (checked in step 1).

### What could slow it down, and the answer

1. **A new process for each call.** Each computer call starts `sudo`, then the command, as the
   agent. The 1.3 ms above was a test computer reading the file itself. Step 2 measures the real
   cost inside gVisor. If a call costs more than about 20 ms over the command itself, the daemon
   keeps one process per session, running as the agent and started once with `sudo`, and hands it
   the calls.
2. **One more network hop** for each tool call: 1.3 ms between two sandboxes, small next to a
   model call, which takes seconds.
3. **Tools the model knows less well.** The computer tools follow each runtime's own (`edit_file`
   takes the same `old_string` and `new_string` as Claude Code's Edit, `apply_patch` is Codex's own
   format), and the measurement counts failed
   tool calls.

## Open questions

1. **Workers**: Claude Code's subagents with the machine tools off, using the computer (to test).
2. **Transcripts**: they live in the runner sandbox; the session saver (`apps/daemon/src/sessions/`)
   reads the agent's home today, so it must read them from there or receive them. Answered in
   Step 2 design: the daemon receives them.
3. **Who starts the runner sandbox**: started with the agent on the host (simple, static), or a
   host manager per session (`docs/HOSTED-SESSIONS.md`). Answered in Step 2 design: per agent,
   by `agent.sh`.
4. **`agy`'s pure tools**: their names in its registry (`call_mcp_tool` is not one), to keep them in
   the custom agent's `tools` list.

## Steps (each ships alone)

1. **Computer tools on the daemon's `/mcp`**, run as the agent, off until a runner uses them
   (design point 1): `bash` with its jobs, the file tools, `glob`, `grep`, `apply_patch` and the
   read-only marks. Built 2026-12-19 (below).
2. **The runner service and the runner image**, one runner sandbox per agent, reaching only its
   daemon (and Google). With it: warm sessions, job events, `web_fetch`, and the cost of a
   computer call measured inside gVisor.
3. **`agy` in metro.box chats** (`docs/NATIVE-RUNTIMES.md` step 2) with the Google login in the
   runner sandbox, on one agent first. It goes first because it is the one runtime that needs a
   login near the agent. Designed in Step 3 design (below). Part B (the chats) was paused
   (Less, 2026-12-20) while `agy` called Google itself; it is built with `agy`'s LLM gateway mode,
   every model call through the daemon and gateway.metro.box (Step 3 as built, part B, below).
4. **Codex in metro.box chats** (`docs/NATIVE-RUNTIMES.md` step 1) in the runner sandbox, through
   the gateway's `/v1/responses`. Designed in Step 4 design (below).
5. **Measure before Claude Code moves**: a set of real chat tasks run both ways (Claude Code with
   its own tools on the box, and in the runner sandbox with the computer), comparing tool calls,
   time to answer and results. Claude Code moves only if it is faster in the runner sandbox and
   every tool in the table works. Designed in Step 5 design (below).
6. **Claude Code's chats, then the main session and the memory routine** move; then `CLAUDE.md`
   changes (Claude Code no longer runs as the `agent` user on the box but in the runner sandbox).

## Step 1 as built (2026-12-19)

- **Where**: `apps/daemon/src/computer/` (`tools.ts` the definitions and the dispatch, `bash.ts`,
  `files.ts`, `media.ts` images and PDFs, `jobs.ts` and `job-tools.ts` background jobs, `glob.ts`,
  `grep.ts` and `search.ts`, `patch-parse.ts`, `patch-match.ts` and `patch-apply.ts` for
  `apply_patch`, `session.ts` what one MCP session keeps, `host.ts` the commands as the agent,
  `run.ts` the bounded process runner), wired in `mcp/tool-catalog.ts` and `mcp/tool-dispatch.ts`.
- **`bash {command, timeout_ms?, run_in_background?}`**: 120 s by default, 600 s at most; stdout
  and stderr together; over 30,000 bytes it keeps the first 20,000 and the last 10,000 and says
  what it cut; a non-zero exit, a signal or a timeout is an error with the output. Each call starts
  in the folder the session's last call ended in, the agent's home at first, so a `cd` carries and
  a variable does not; a timed-out call keeps the folder it started in, and a folder that is gone
  falls back to the home with a note. With `run_in_background: true` it starts a job instead and
  answers its id (`job-1`) at once.
- **`bash_output {job_id, wait_ms?}`** answers what the job printed since the last read (the first
  20,000 and the last 10,000 bytes of it) and whether it runs or how it ended; a non-zero exit is
  an error. With `wait_ms` (600,000 at most) it answers as soon as the job prints something or
  ends, so the model does not ask again and again. **`bash_kill {job_id}`** stops the job and
  everything it started.
- **`read_file {path, offset?, limit?}`**: numbered lines, 2,000 lines and 100,000 bytes a call,
  lines over 2,000 characters cut, the answer says where to read on; folders and other binary
  files refused. A `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` file up to 3,750,000 bytes comes back
  as MCP image content and a `.pdf` up to 10 MiB as an embedded resource of type
  `application/pdf`, each after one text line, and only when its first bytes match its type; over
  the cap is an error that names it.
- **`write_file {path, content}`** (10 MiB, a temporary file then a rename, the old mode kept, a
  link followed, missing folders made) and **`edit_file {path, old_string, new_string,
  replace_all?}`** (fails, changing nothing, when `old_string` is missing or not unique; refuses a
  file that is not UTF-8 text).
- **`glob {pattern, path?}`** and **`grep {pattern, path?, glob?, output_mode?, -i?, -n?, -A?,
  -B?, -C?, head_limit?}`** take Claude Code's own parameters. `glob` answers 100 paths at most,
  the ones changed last first; a pattern with no `/` matches the file name at any depth; hidden
  files are in, `.git` is out. `grep` lists the files by default, or the numbered lines with
  context (`content`), or the matches per file (`count`), cut at 30,000 bytes. Both use ripgrep
  when `rg` is on `/usr/bin:/bin:/usr/local/bin`, else `find` and `grep` (`grep -P` when it works,
  `-E` otherwise; the file filter then counts only the file name part). **The agent image
  (`deploy/agent/Dockerfile`, Ubuntu 24.04) installs ripgrep since 2026-12-19**; each agent gets
  it at its next start and runs the `find` and `grep` path until then. The answers keep the same
  shape (with ripgrep, a `.gitignore` is followed by `grep`).
- **`apply_patch {input}`**, only in a Codex session: Codex's own format (`*** Begin Patch`, `***
  Add File:`, `*** Delete File:`, `*** Update File:` with `*** Move to:` and `@@` hunks, `*** End of
  File`, `*** End Patch`), matched like Codex (exact, then without trailing spaces, then trimmed,
  then with typographic dashes, quotes and spaces made plain). Every hunk is matched in memory
  first, later ones seeing what earlier ones wrote: one that does not match fails the whole patch
  and nothing is written. Then the writes go through `write_file`'s script and the removals last;
  a write the agent's permissions refuse is an error that names what was already done. The answer
  is Codex's: `Success. Updated the following files:` then `A`, `M` or `D` and the path.
- **Paths**: absolute, or relative to the agent's home (`~/` too), for every file tool, `glob`,
  `grep` and `apply_patch`; only `bash` follows the saved folder.
- **As the agent only**: `bash` runs `sudo -n -u agent -- env -i … /usr/bin/timeout -k 5 <s>
  /bin/bash -c` with the agent's own `PATH` (`asUserSession`: `~/.local/bin` first, then
  `/usr/local` and the system), so the time limit stops the whole process group as the agent; the
  file tools, `glob` and `grep` run fixed `/bin/sh` scripts with `PATH=/usr/bin:/bin` (`asUser`), so
  the agent's permissions decide what they read and write. Without an agent user (macOS, a root
  daemon) every computer tool answers an error and nothing runs, never as Metro's own user.
- **As free as today** (tested in `test/computer-keeps.test.ts`): a process the agent detaches with
  `nohup` or `setsid` keeps running after its `bash` call returns, since `timeout` signals its
  process group only when the time runs out; `bash` and jobs get the agent's own `PATH`.
- **Background jobs** (`jobs.ts`): `sudo -n -u agent -- env -i … /usr/bin/timeout -k 5 0
  /bin/bash -c`, so there is no time limit (a long video export runs to its end) but a stop reaches
  the whole process group as the agent, with a `SIGKILL` 5 seconds later. 8 live jobs per MCP
  session at most, the 32 most recent remembered; each read keeps only the new output, capped.
  Closing the MCP session stops its jobs: the runner's session when another takes the slot or the
  daemon stops, a side session after 10 idle minutes, so a long job is waited on with `bash_output`.
- **The saved folder is only a `cd` target**: the shell reports where it ended through an `EXIT`
  trap on the stderr pipe, after a random mark, and the daemon keeps it per MCP session
  (`ComputerSession`) only when it is an absolute path of 4,096 characters at most with no newline.
  It goes back as the shell's `$1`, never into the script text and never into a `cd` or a spawn
  by Metro itself, so the agent's shell under `sudo -u agent` is the only one that ever opens it.
- **Off until a runner asks**: listed in `tools/list`, always loaded, and callable only in an MCP
  session whose first request carried `x-metro-computer` (`COMPUTER_MCP_HEADER` in
  `@metro-labs/core/chat`): the `initialize`, or the request that adopted an unknown session id.
  **The header's values**: missing or empty means no computer tools; `codex` (any case) means the
  base tools plus `apply_patch`; any other value (`1`, `claude`, `agy`) means the base tools. The
  header on a later request changes nothing. In any other session a call answers
  `unknown tool: <name>`, as for a name Metro does not know, and so does `apply_patch` in a session
  that is not Codex's. Today's runner, chats and side sessions send no such header, so nothing
  changes for any agent.
- **No channel rule**: they are in `UNGATED` (no station, no account, no `approval` field) and skip
  the scope check and the policy gate, since no station or account is involved. Groups:
  `read_file`, `glob`, `grep` and `bash_output` are read; `bash`, `bash_kill`, `write_file`,
  `edit_file` and `apply_patch` are write, `bash` and `bash_kill` destructive.
- **Reads at the same time, checked**: the read tools publish `readOnlyHint: true`, the runner's
  proxy passes it through (`packages/sdk-runner/src/tool-proxy.ts`), and the Claude Code of the
  pinned Agent SDK (0.3.290, the native `claude` binary of
  `@anthropic-ai/claude-agent-sdk-<platform>`) makes an MCP tool concurrency safe from it: its MCP
  tool wrapper has `isConcurrencySafe(){return …mayOverlap||(annotations?.readOnlyHint??!1)}`,
  and its tool runner groups consecutive concurrency-safe calls into one batch run side by side
  (and its streaming executor starts a safe tool while other safe ones run), up to
  `CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY`.
- **The guard** keeps every computer tool off the main thread, as it does `Bash`, `Read`, `Write`,
  `Edit`, `Glob` and `Grep`, but for `read_file` on an image, as `Read` on one, and holds `write_file`, `edit_file`, `bash` and the paths of an
  `apply_patch` to the same skills and memory places (their paths read from the agent's home).
- **Nothing is logged** but the tool name, the time and whether it worked (debug level): never a
  command, an argument, an output or a file's content.
- **Not measured here**: the cost of a call (`sudo`, then `timeout`, then `bash`, inside gVisor) is
  measured in step 2, once the runner sandbox exists, since the tools stay off until then.

## Step 2 design (2026-12-19)

Step 2 builds the runner sandbox, the runner service inside it and the daemon's side of the link.
No chat moves to it yet: step 3 sends `agy` chats there. Step 2 ends with a test turn and the
measurements below, on one test agent.

### A private link per agent

- Today every agent sandbox is on the shared `agents` network, where sandboxes cannot reach each
  other (`enable_icc=false`, `deploy/infomaniak/host-setup.sh`). A runner sandbox there could not
  reach its own daemon.
- Each agent gets one more network, `link-<name>`, made `--internal` (no route outside), with only
  `agent-<name>` and `runner-<name>` on it.
- The runner sandbox is on `link-<name>` only. It reaches its daemon on port 8420 and nothing else,
  not even the internet. The daemon's address on the link is fixed and handed in as a file, since
  Docker's DNS fails under gVisor on custom networks (`docs/INFOMANIAK.md`).
- `agy` reaches Google through its daemon (step 3): a CONNECT proxy in the daemon that lets through
  only Google's hosts. The runner sandbox itself stays offline.
- **Tested on the Geneva server** (2026-12-19, throwaway Alpine sandboxes under `runsc-agent`,
  Docker 29.10.2):
  - A running gVisor sandbox does not see a network joined while it runs (`docker network
    connect` answers ok, the sandbox shows the interface only after a restart). So each agent
    starts again once to get its link (a short stop).
  - Started with both networks (`docker run --network name=agents --network
    name=link-<name>,ip=…,mac-address=…`), the agent keeps its internet through `agents`, the
    runner side reaches its port 8420 over the link, and the runner side has no internet.
  - Docker gives an interface a new MAC address at every start, and the other side keeps the old
    one for about 29 s, so after a restart the link is down that long. **A fixed MAC on the link**
    (agent and runner both) kept it working across three restarts in a row.
- `agent.sh` gets `runner <name>` and puts the link in `start`: one /29 per agent, its place
  taken from the agent's port (like the port, kept in `/srv/agents/<name>/`), fixed addresses
  and fixed MAC addresses for both sides.

### The runner key

- The daemon makes a runner key at boot (`<agents dir>/runner-key`, 0600, like the MCP token):
  never in the agent view, a bundle or an export. `agent.sh` copies it into the runner sandbox,
  read-only.
- The daemon accepts it where it accepts the agent key today (`/mcp`, `/gateway`, the session
  staging, the skill loader) and, like the agent key, never through Caddy (`cameThroughProxy`).
  The daemon shows the same key when it opens a turn stream to the runner, so one secret proves
  each side to the other.
- Today Claude Code runs as the agent with the agent key in its environment, so its Bash can read
  it. Once the main session moves (step 6), the agent key leaves the agent user: the agent's shell
  then holds no key at all.

### The runner service

- It runs today's chat process (`packages/sdk-runner/src/chat-main.ts`) unchanged, one per chat,
  as a user `runner` in the runner sandbox, started by a new `metro runner` command. Its MCP url
  and gateway point at the daemon on the link, with the runner key, and its session asks for the
  computer (`x-metro-computer`).
- The daemon already starts chat turns through one seam (`spawn` in `apps/daemon/src/boot/boot.ts`,
  `claude/chat-process.ts`). A second spawner opens a WebSocket to the runner service and carries
  the same JSON lines both ways (`turn`, `answer`, `stop`, `end` in; `part`, `delta`, `done`,
  `ask`, `idle` out). So `ChatTurns`, kept sessions, approvals, stop and the 8 hour and 24 hour
  limits stay in the daemon, unchanged.
- The daemon picks the spawner by runtime, never by a setting: `agy` and Codex chats go to the
  runner (steps 3 and 4), Claude Code chats stay on the box until step 6.
- **Files**: a turn names the agent's own paths (`~/chat-files/...`). The runner service reads the
  turn's images through the computer's `read_file` and inlines them as today (5 at most, 3.75 MiB
  each), and the model reads the other files with `read_file`. No new route. `share_file` drops
  its local check: the daemon copies the file as the agent and reports a missing one.
- **Transcripts**: the runtime writes them in the runner sandbox's volume. The runner service sends
  new transcript lines to the daemon on the same stream, and the daemon's session saver forwards
  them to api.metro.box as today. A chat resumed in a runner that lacks its transcript gets it from
  the daemon (`sessions/stage` answering the file instead of writing it in the agent's home).
- **Guard**: the hooks run in the runner sandbox and are told the agent's home
  (`METRO_AGENT_HOME`), so skills and memory paths are checked against the agent's home, not the
  runner's.

### Job events and `web_fetch`

- **A job's end reaches its session**: the runner's MCP session names its turn stream (a header),
  so when a background job ends the daemon sends a `job` line on that stream, and the runner
  service hands it to the session as a message, the way the main runner hands it channel
  messages. With `bash_output`'s wait, the model never polls.
- **`web_fetch`**: a computer tool that fetches a page as the agent (`curl`, like a `send` by url)
  and answers it as text, cut to a size. It replaces WebFetch, which the runner sandbox cannot
  run with no internet.

### Warm sessions

- The daemon keeps a quiet chat session 10 minutes today (`KEEP_MS`, at most 2 kept and 5 live),
  because each costs memory in the agent's sandbox. In the runner sandbox a waiting session costs
  about 45 MB, outside the agent's memory, so a runner session is kept 60 minutes, up to 6. The rule
  that a kept session takes only the same person with the same effort and model stays.
- The daemon keeps one runner process started ahead for the next new chat: a new chat has nothing
  to resume, so a process already started can take it. A chat that comes back after its session
  ended still starts a process, and resumes its transcript.

### The runner sandbox and its image

- `runner-<name>`: runtime `runsc-agent`, a memory limit of its own (1 GB to start), restarted always, no
  published port, and the volume `/srv/agents/<name>/runner` for the transcripts and,
  later, `agy`'s login (restic already backs up `/srv/agents`).
- **Image**: `ghcr.io/bonustrack/metro-runner:<CLI version>`, built by the publish workflow right
  after `npm publish`, from the published package: the CLI (the runner service, the hooks, the chat
  process with the pinned Agent SDK and its Claude Code), Codex and `agy` at versions pinned in the
  repo, and ripgrep. Public, like the other images. How `agy` is installed is checked in step 2.
- **Updates**: nothing on the host updates agent sandboxes today. A host timer,
  `metro-runners.timer` (every minute, like `metro-update.timer`), reads each agent's CLI version
  from its volume, checks its shape strictly, and when `runner-<name>` runs another version, pulls
  that image and starts the runner again. So one number, the CLI version, moves the daemon, the
  computer tools and the runtimes. Starting a runner again ends its warm sessions, as a daemon
  update ends chat processes today. Since 2026-12-30 it follows the version the daemon runs, not the
  one installed, and waits while the agent works in a chat (`deploy/infomaniak/README.md`).
- Not chosen: the runner installing the CLI itself, as the box does. It needs no host timer, but
  costs a 1.2 GB copy per runner and shares no memory between runners.

### Measured at the end of step 2 (one test agent)

- A computer call from the runner: `read_file` and `bash true`, p50 and p95, through `sudo` as the
  box runs it. If a call costs more than about 20 ms over the command, step 2 adds the one process
  per session (What could slow it down, point 1).
- The start of a chat process in the runner and on the box, and the time to the first reply line,
  cold and warm.
- Input tokens per call for Claude Code and Codex, with their machine tools off and on.

### Server changes, each asked first

1. ripgrep in the agent image (each agent gets it at its next start).
2. The test agent: its link network, a start again with the link (a short stop), its runner
   sandbox.
3. `metro-runners.timer` on the host.

## Step 2 as built (2026-12-19)

The code half of step 2. Nothing here runs on the server yet: the link network, the runner
sandbox and its image are the deploy half.

- **The runner key** (`apps/daemon/src/agents/runner-key.ts`): `mrk_` plus 32 random bytes in
  base64url, written at boot to `<agents dir>/runner-key` (0600) and kept across restarts; a file
  that does not hold a key of that shape is replaced. `setRunnerKey` keeps its SHA-256 beside the
  key map, and `agentIdForKey` answers it as the sole agent of the key map (none when the map holds
  no agent or more than one), so it opens `/mcp`, the gateway, `/api/tail`, uploads, `/attach`,
  `/mcp/sessions/stage` and the skill loader exactly as the agent key does, and nothing through
  the proxy. The agent view never copies it (and removes one found there), and the bundle carries
  none. A key that cannot be written is logged, and the daemon runs on without a runner.
  `test/runner-key.test.ts`.
- **`web_fetch {url}`** (`computer/web-fetch.ts`, `computer/html-text.ts`): curl as the agent,
  `http` and `https` only for the url and each of 5 redirects, 10 s to connect, 30 s in all, 3 MiB
  read; HTML answered as text with its title, links, headings, lists, tables and code blocks
  kept, text, JSON and XML as they are, anything else refused with a pointer to `bash` and
  `read_file`; 100,000 characters at most. No `prompt` parameter: the tool answers the page and the
  model reads it. A status of 400 or more is an error that still carries the text. Read group,
  `readOnlyHint`, computer sessions only, off the main thread.
- **Job events**: the daemon names each chat process's turn stream (`ChatProcess.stream`, sent
  as `stream` in its first turn line), and the chat process puts it on its MCP requests
  (`x-metro-turn-stream`). When a job of that session ends and `bash_output` has not shown its end
  within a second (and no `bash_kill` or close stopped it), the daemon sends
  `{t: 'job', id, status, signal, failed?, ms}` to that chat process, which gives its session one
  message, `Metro: the background job <id> you started with bash ended ...`, once no person turn
  runs; the answer is a post. A chat process with a live job is neither ended nor kept when idle.
  This works for chats on the box too, which have no computer today, so it changes nothing there.
- **The runner link** (`@metro-labs/core/runner-link`): the daemon opens `ws://<runner>/chat` on
  port 8421 with `Authorization: Bearer <runner key>`; one WebSocket is one chat process. Its first
  message is `runner.setup {model, models, mode, prompt}` (what the box passes a chat process in
  its environment today; a process that gets no setup within 10 s is closed), then chat lines pass
  both ways unchanged. Control messages start `{"t":"runner.`: `eof` (the daemon closed stdin),
  `signal` (SIGTERM or SIGKILL), `resend` in; `stderr`, `transcript`, `exit {code}` out. A pid line
  from the runner is never used to signal anything on the box (`ChatProcess` passes no pids for a
  runner process, so a kill is a `runner.signal`).
- **The runner service** (`packages/sdk-runner/src/runner-service.ts`, `runner-process.ts`,
  `runner-mirror.ts`, `runner-main.ts`): `Bun.serve` on `0.0.0.0:8421`, `/health` open, `/chat`
  only with the runner key (compared by SHA-256 in constant time), 16 MiB a message. Each
  WebSocket starts `chat-main.ts` with the setup in its environment, in its own process group, and
  a closed socket ends it (SIGTERM, SIGKILL after 5 s). A chat process announces its session
  (`{t: 'session'}`), and from then the mirror sends every new byte of that session's files under
  `~/.claude/projects/<runner folder>` once a second (256 KiB chunks, 8 a file per tick, and a last
  pass when the process ends).
- **The computer mode of a chat** (`METRO_RUNNER_COMPUTER`, set by `metro runner` to `base`): the
  chat asks for the computer (`x-metro-computer: base`), turns off Claude Code's tools that touch
  the machine (`MACHINE_TOOLS` in `chat-turn.ts`, by name in `disallowedTools`: Bash, Read, Write,
  Edit, Glob, Grep, NotebookEdit, WebFetch, Monitor, EnterWorktree and ExitWorktree) and keeps every
  other tool a chat on the box has (until 2026-12-21 it kept only a short list, which left out
  SendMessage and ListAgents, see Step 5 design), and its system prompt says the computer tools
  work in the agent's home. Turn images are read through `read_file` and inlined as today (an image the call
  does not answer is left out and logged). `share_file` resolves a path against the agent's home
  (`METRO_AGENT_HOME`) and drops its local check. A resumed session, and a worker transcript or
  session file a tool needs, is fetched from the daemon into the runner's project folder
  (`stage-file.ts`): the staging endpoint takes `{session, file: true}` (with `worker` or `path`
  too), stages as before, then answers the file's bytes (404 when it has none).
- **`metro runner`** (`packages/cli/src/runner.ts`): reads the key at `/etc/metro-runner/key`
  (`METRO_RUNNER_KEY_FILE` overrides it), the daemon at `METRO_RUNNER_DAEMON`, and the agent's home
  at `METRO_AGENT_HOME` (`/home/agent` by default). It loads the store `METRO_RUNNER_STORE` names
  (`loadRunner` in `agent.ts`) and refuses one not prepared for this version: it never installs or
  downloads anything (`test/runner.test.ts`). It writes `~/.claude/settings.json` (Metro's hooks,
  the privacy settings, sessions kept), then runs the service with the gateway at
  `<daemon>/gateway` (the runner key in `x-metro-key` and as `ANTHROPIC_AUTH_TOKEN`, since the runner
  has no Claude login), MCP at `<daemon>/mcp`, and the launch defaults `metro agent` uses. The hooks
  read `METRO_AGENT_HOME` before `HOME`.
- **The remote spawner** (`apps/daemon/src/chat/runner-spawner.ts`, `remote-child.ts`,
  `transcripts.ts`, `runner-setup.ts`): the url is `/etc/metro-runner-url` (`http://<ip>:<port>`,
  nothing else; no file means no runner, and a spawn answers 503). A `RemoteChild` looks like a
  child process to `ChatProcess`; a refused or unreachable runner ends the reply as one that could
  not start. Transcript chunks are appended as the agent into the agent's project folder at the
  offset they name; a copy of another size answers `runner.resend` from that size, and the session
  saver uploads them as it does any session file. One process is started ahead after the first
  runner chat (only then, so a box with no runner starts nothing), and replaced when the setup
  changes; any chat takes it, new or resumed, since a chat process does nothing of its own before
  its first turn line. `ChatTurns` takes `runner: {spawn, takes}`; boot wires `takes: () => false`,
  so no chat goes to the runner until step 3.
- **Warm sessions**: a runner session is kept 60 minutes, 6 at most, with 9 live, counted apart
  from the box's 2 kept and 5 live (`kept.ts`); the 3 running turns stay one cap for both.
- **`bun run runner-check`** (`scripts/sdk-runner/runner-check.ts`, outside the gate, run on Emma,
  see Measured on the test agent):
  one chat turn through the remote spawner (time to connect, to the first delta, in all, and the
  transcript bytes copied), then 200 `read_file` and 200 `bash true` calls with the runner key at
  `METRO_RUNNER_DAEMON`, p50 and p95. Run it in the runner sandbox for the computer calls over the
  link (`METRO_RUNNER_KEY_FILE=/etc/metro-runner/key`), and as `metro` in the agent sandbox for the
  turn (the key at `<agents dir>/runner-key`, the url file). A sandbox has no checkout, so the
  script goes in as one file: `bun build --target=bun scripts/sdk-runner/runner-check.ts`.

### Measured on the test agent (Emma, beta.401, 2026-12-19)

- **Computer calls over the link** (from the runner sandbox, 200 each, none failed): `read_file`
  p50 45 ms, p95 59 ms; `bash true` p50 39 ms, p95 57 ms. The same calls made inside the agent
  sandbox: `read_file` p50 60 ms, p95 170 ms; `bash true` p50 45 ms, p95 61 ms. The link adds
  nothing measurable. Whether `sudo` costs more than about 20 ms over the command (What could slow
  it down, point 1) needs the bare command timed in the sandbox, which was not done.
- **A runner turn started by the daemon**: connected in 12 ms, first delta at 1.6 s, done at
  1.7 s, 126 KB of transcript copied back. The first turn the runner ever ran took 3.5 s to its
  first delta.
- **Not measured yet**: the same turn on the box today, so there is no before and after. Step 3
  measures both on Emma's own chats before any of them moves.
- **Before the restart that gave Emma her link**: the restart wipes everything outside the four
  mounted folders, and Emma ran five Postgres servers she had started by hand, one with its data in
  `/tmp`. Each data folder's `postmaster.opts` names the exact command, and a script started from
  an `@reboot` crontab line brings them back. Look for such servers before recreating any agent.
- **Left as limits**: a transcript the runtime rewrites (not appends) is not sent again; a file
  `share_file` names that is missing is left out of the reply and logged, not told to the model;
  the memory routine tool answers that it is not set up in the runner; the design's Monitor lines
  are not built.

## Step 3 design (2026-12-20)

`agy` answers metro.box chats from the runner sandbox, on Emma first. Nothing else moves: Claude
Code chats, the main session and the memory routine stay on the box.

### What was measured (2026-12-20)

- **Proxy and hosts** (Less's Mac, `agy` 1.6.1, a local proxy that logs only host names): `agy`
  follows `HTTPS_PROXY` (Go's standard proxy support). A one-line prompt reached seven hosts.
  With a proxy that lets through only `daily-cloudcode-pa.googleapis.com` (the model),
  `aicode.googleapis.com`, `oauth2.googleapis.com` (the token refresh) and `www.googleapis.com`,
  it answered the same, in 5 s; the refused ones were Google's usage logging
  (`play.googleapis.com`), the profile picture (`lh3.googleusercontent.com`) and the
  auto-updater (a `run.app` address).
- **Login** (the runner image on Linux, no keyring): `agy login --status` exits 1 when signed out.
  `agy login --no-browser` prints a Google sign-in address and waits for the code. The sign-in
  uses PKCE (S256), offline access and one scope, and Google sends the browser to
  `https://antigravity.google/oauth-callback`, which shows the code. On the Mac the login is in
  the Keychain; the Linux binary knows the desktop keyrings and an `auth.json` file, so where the
  runner keeps it is checked at the first real sign-in.
- **Conversations** are one SQLite file each (`~/.gemini/antigravity-cli/conversations/<id>.db`),
  rewritten in place, never appended.
- **Events** (`--output-format stream-json`): `init` (the conversation id, the tool list),
  `step_update` (each step, its tool and parameters, its tokens), `text_delta` (test F of
  `docs/NATIVE-RUNTIMES.md`) and `result` (status, answer, tokens, denied actions). In headless
  mode a tool that needs a permission is refused and named in `denied_actions`.
- **Models**: `agy models` lists the ids the organization's Gemini connection uses
  (`gemini-4-neon-high`, …), so a model id passes as it is.
- **ACP** (`agy acp`, Less's Mac, a local MCP server with one tool): `initialize` announces
  session load and resume, image prompts and MCP over HTTP. A session given one HTTP MCP server
  with headers sent all of them on every request (6 of 6), asked permission for the tool call
  (allow once, reject once), and answered with the tool's result. With the custom agent: 6,720 new
  input tokens and 9.5 s, against 18,106 and 13.2 s without. With it, asked to run a command, it
  said it has no terminal; `search_web` and `generate_image` worked through the four hosts, and the
  image was saved in `agy`'s own folder.

### The Google login, in the runner only

- An admin signs the agent's runner in from the machine page (Settings, Antigravity): Metro asks
  the runner for a sign-in address (the runner runs `agy login --no-browser`), the admin opens it
  in their own browser, signs in, and pastes the code Google shows. Metro passes the code to the
  runner, which hands it to `agy`, then reads `agy login --status`. Sign out runs `agy logout`.
- **The code crosses the page and the daemon, the login never does.** The code works once and is
  worthless without the PKCE verifier, which stays inside `agy`. The refresh token is written
  only in the runner's home (`/srv/agents/<name>/runner`, 700, user `runner`), out of the agent's
  reach, and nothing ever reads it out.
- One login per agent, so each agent's Google account stays its own (Decision 3).
- Daemon routes, admin only: `GET /api/runner/login` (signed in or not), `POST /api/runner/login`
  (start; answers the address), `POST /api/runner/login/code` (`{code}`), `DELETE
  /api/runner/login`. The daemon reaches a new `/login` path of the runner service with the
  runner key; one sign-in waits at a time, 10 minutes at most.

### Google through the daemon

- **A CONNECT proxy in the daemon on port 8422**, which Docker does not publish: the runner
  reaches it on the link, other sandboxes cannot (the `agents` network has no traffic between
  sandboxes), the public address never does.
- **The runner key is the proxy credential**: `HTTPS_PROXY=http://runner:<key>@<agent link
  ip>:8422`, which Go sends as `Proxy-Authorization`. Anything else is 407, and a request carrying
  `x-forwarded-for` is refused. The agent, in the same sandbox as the daemon, reaches the port but
  cannot read the runner key (`<agents dir>/runner-key`, 0600, user `metro`).
- **Only `CONNECT <host>:443` to the four hosts above** (`oauth2.googleapis.com` also takes the
  sign-in's code exchange); any other host, port or method is 403 and logged with its host, so a
  host Google adds shows at once. The list is one constant. The daemon resolves the name itself
  and refuses a private, loopback or link-local address.
- **The tunnel carries bytes only**: TLS runs end to end and the daemon never sees inside. One log
  line per tunnel (host, bytes each way, duration), never content.
- Only `HTTPS_PROXY` is set, with `NO_PROXY` naming the daemon's link address: `agy`'s calls to
  `/mcp` are plain HTTP and go straight to the daemon. The runner sandbox stays offline otherwise.

### The `agy` chat process

- The setup line that starts a chat process in the runner gains `runtime: 'agy'`; the runner then
  starts `agy-main.ts` (new, `packages/sdk-runner`) instead of `chat-main.ts`. The lines both ways
  stay the same (`turn`, `answer`, `stop`, `end` in; `part`, `delta`, `done`, `idle` out), so
  `ChatTurns`, kept sessions, stop and the 8 hour and 24 hour limits stay in the daemon.
- **Driven through `agy acp`** (the Agent Client Protocol, JSON-RPC on stdio), not stream-json:
  `agy acp --agent metro --disable-telemetry`, in one folder per chat under the runner's home,
  with the proxy settings above. Stream-json cannot work here: its `--settings` refuses
  `mcpServers` and its MCP file is one per home, while each chat process sends its own
  `x-metro-turn-stream`. ACP names the MCP servers per session.
- **`session/new`** names one MCP server, `metro` (`type: http`): the daemon's `/mcp` on the link,
  with the runner key, the chat header, the chat's turn stream and `x-metro-computer: agy`; then
  the model (`session/set_model`) and the effort. A chat it already knows is `session/load`ed.
- **The custom agent `metro`** (`.agents/agents/metro.md` in that folder: `mainAgent: true`,
  `inheritMcp: true`, `tools: [search_web, generate_image]`, no body, so Google keeps
  Antigravity's own system prompt) turns `agy`'s machine tools off: terminal, files, browser
  (Decision 8).
- **Metro answers `agy`'s permission requests**: allow once for a `metro` MCP tool and the two
  pure tools, reject anything else. Metro's policies and approvals then apply in the daemon and
  mcp.metro.box as for every chat. This is stricter than `--dangerously-skip-permissions`, which
  stays unused.
- **Metro's chat rules** go as the first message of a new session (test B), never in the system
  prompt (which Google refuses) and not in a rules file (test C: not read in print mode).
- **Lines**: `agent_message_chunk` becomes `delta`; a completed `tool_call_update` becomes a
  `part` with the tool's name, as Claude Code chats show tools; the `session/prompt` result
  (`stopReason`, tokens) becomes `done`; an error or a process that dies becomes `done` with the
  error. The turn's images go inline in the prompt (`promptCapabilities.image`), as Claude Code
  chats send them.
- **A generated image** lands in `agy`'s folder in the runner, where neither the agent nor the
  chat can read it. The process sends it back on the runner stream, and the daemon shares it into
  the chat as `share_file` does (written as the agent in `chat-files`).

### Which chats go to the runner

- A chat goes to `agy` when its model is on a `gemini` connection (the chat's own pick, else the
  agent's route) and the agent has a runner that answers with a signed-in `agy`. `takes` in
  `boot.ts` becomes that test; every other chat stays where it is.
- Without a runner or a login, a Gemini chat gets one line saying the runner is not signed in to
  Google, with the machine page's link, instead of today's 429.
- A switch to or from a Gemini model starts a new session given the chat's visible messages
  (`docs/NATIVE-RUNTIMES.md`, Decision 2). The route's effort becomes `--effort`.

### Sessions and usage

- The conversation lives in the runner's home (restic backs up `/srv/agents`). `chats.session`
  holds `agy:<conversation id>`, so a Claude Code session is never resumed in `agy` or the
  reverse. It is not uploaded to Metro's sessions, since the file is rewritten in place; a
  conversation the runner lost starts again from the chat's visible messages.
- `agy` calls Google itself, so gateway.metro.box sees none of it: no `model_calls` row, no usage
  window, no fallback. The daemon logs each turn's tokens from the `session/prompt` result; the
  Gateway page misses these chats at first.

### What `agy` chats lack at first

- Background workers (Claude Code's Agent tool; `agy`'s own subagents go off with its tools), live
  activity, voice, the main session, and a fallback to another provider's model.

### Measured before it reaches another agent (Decision 7)

- Gemini chats fail today (every call 429), so there is no speed to beat on the same model. On
  Emma, the same ten real chat tasks run on her current chat model (Claude Code on the box) and on
  Gemini in the runner: time to the first delta and to the answer, tool calls, and whether every
  Metro and computer tool worked. It goes further only if every tool works and the first delta is
  not slower.

### Server changes

- None on the host: Emma's link, runner and timer exist. The release's runner image carries the
  new process. Less signs Emma's runner in from her machine page.

### Answered (Less, 2026-12-20)

1. **The pure tools that stay**: `search_web` (Google search) and `generate_image`, which have no
   twin on the computer, if they work through the four hosts; `read_url_content` goes (twin of
   `web_fetch`). Decision 8.
2. **No background workers at first** in `agy` chats, on Emma first. Decision 9.

## Step 3 as built, part A (2026-12-20): the login and the proxy

**Removed on 2026-12-22** (Less): no chat used them once part B ran `agy` in its gateway mode,
and the login was a Google credential kept in the runner for nothing. The runner has no `/login`
route, the daemon no `/api/runner/login` and no proxy, the page no Antigravity group, and the
login left on Emma's runner was signed out (`agy logout`). What follows is the record of what was built.

No chat goes to `agy` yet; part B adds the chat process and the routing.

- **The sign-in**: the runner service's `/login` routes run `agy login --no-browser`
  (`packages/sdk-runner/src/agy-login.ts`, `login-routes.ts`), the daemon relays them at
  `/api/runner/login` (`apps/daemon/src/chat/runner-login-api.ts`, admin), and the machine page's
  Settings tab has an Antigravity group (`apps/app/src/components/machines/RunnerLogin.tsx`) for
  daemons from 0.1.0-beta.403: Sign in with Google opens Google's address from a link button,
  one field takes the code, Finish hands it on; Sign out asks first. The page trims the code and
  accepts only an `https://accounts.google.com/` address.
- **The proxy**: `apps/daemon/src/chat/runner-proxy.ts` (with `runner-proxy-head.ts` and
  `runner-tunnel.ts`), as designed. The address check reuses `publicConnectorAddress`, stricter than
  the design: every IPv6 address outside `2000::/3` and the documentation ranges are refused, and a
  name is refused when any of its addresses is not public. A head that cannot be read is 400, a
  failed lookup or connection 502, a setup over 10 s 504.
- **`agy`'s environment** (`agy-env.ts`): `HTTPS_PROXY` with the runner key, `NO_PROXY` the
  daemon's link address and loopback, every other proxy variable removed. Part B's chat process
  does not use it: `agy` runs in its gateway mode there.
- Rules: `docs/rules/SDK-RUNNER.md`, The runner service.

## Step 3 as built, part B (2026-12-20): the chats, through the gateway

Less's call (2026-12-20): `agy` runs in its LLM gateway mode, so every model call it makes goes
through the daemon and gateway.metro.box, which sends it to Google with the organization's Gemini
connection. These chats are `model_calls` rows on the Gateway page like any other, and `agy`
needs no Google login of its own.

### What was measured (Less's Mac, `agy` 1.6.1, no traffic to Google)

- **The gateway mode**: with `AGY_LLM_GATEWAY_URL` and `AGY_LLM_GATEWAY_API_KEY`, `agy` needs no
  sign-in and sends the key as `Authorization: Bearer`. It calls only that address:
  `GET <url>/v1beta/models?pageSize=1000` (after a 401 also `GET <url>/v1/models`), then
  `POST <url>/v1beta/models/<model>:streamGenerateContent?alt=sse` (one short call without tools,
  then the turn with its tools). The body is the Gemini API's `GenerateContentRequest`
  (`contents`, `systemInstruction`, `tools`, `generationConfig`, plus a `labels` field).
- **Its own tools in this mode**: `search_web` is `POST .../<chat model>:generateContent` with a
  `googleSearch` tool, answered as JSON; `generate_image` is `POST
  .../gemini-3-pro-image:generateContent` when the model list offers an image model, and the
  image is saved in `agy`'s own folder (`~/.gemini/antigravity-cli/brain/<conversation id>/`,
  its name in lower case).
- **The real check** (`~/work/agy-gateway/local/gw-local.ts`, not in the repo): the real chat
  process (`agy-main.ts`) started the real `agy` with the address of the real daemon route
  (`handleGatewayRelay`), which relayed to the real gateway handler (`handleRequest`), which
  sent each call to a fake Cloud Code; a proxy that refused every host was set too. Three chats
  (an answer, `search_web`, `generate_image`) finished; the proxy saw no attempt at all; every
  call reached the fake Cloud Code as the envelope `{model, project, userAgent, requestType,
  requestId, request}` with `agy`'s body untouched inside; there were 10 `model_calls` rows with
  the chat, the tokens and the effort; the gateway got the MCP token and the chat's askers;
  `agy`'s environment held only the two `AGY_LLM_GATEWAY_*` variables,
  `AGY_CLI_DISABLE_AUTO_UPDATE`, `HOME` and `PATH`; and the generated image reached the chat.
- **`CLOUD_CODE_URL`, measured and not used**: it moves every Cloud Code call (plain http is
  accepted, a path prefix is kept), but `agy` still needs its own Google sign-in, refreshes its
  token at `oauth2.googleapis.com` by itself, and sends account calls besides the model call
  (`loadCodeAssist` three times, `fetchUserInfo`, `fetchAdminControls`, `writeTrajectoryAcls`,
  `recordTrajectoryAnalytics` with the whole conversation, 121 KB). So it needs the runner's
  login, the proxy and a list of allowed methods, and with a proxy that refused Google, the real
  binary stopped at its token refresh. The gateway mode needs none of these. `AGY_ADC_AUTH`
  (Google's application default credentials) sends the model calls straight to Vertex AI and
  was not used either.

### As built

- **gateway.metro.box** `GET /v1/gemini/<connection id>/<chat model>/v1beta/models` and `POST
  /v1/gemini/<connection id>/<chat model>/v1beta/models/<model>:streamGenerateContent` or
  `:generateContent` (`packages/inference/src/gemini-api.ts`, `apps/gateway/src/app.ts`): a box's
  MCP token only. The rules: `docs/rules/MODELS.md`, `agy`'s own Gemini calls.
- **The daemon** `GET` and `POST /gateway/gemini/<chat id>/<connection id>/<chat
  model>/v1beta/...` (`apps/daemon/src/gateway/gemini-relay.ts`): the key in `Authorization:
  Bearer`, checked through the key map (`agentIdForKey`, which takes the runner key), refused
  through the public address, never in the path, and the path is never logged. The call goes up
  with the MCP token, the chat from the path and the chat's askers, and streams back byte for
  byte.
- **The runner**: the setup line carries `runtime: {name: 'agy', pick}`, the runner service
  passes the pick as `METRO_RUNNER_PICK`, and `agy-main.ts` gives `agy` only `PATH`, `USER`,
  `LOGNAME`, the locale, `TMPDIR`, `TZ`, `TERM`, `SHELL`, `HOME`, `AGY_LLM_GATEWAY_URL` (a
  loopback address in front of the daemon, with the chat, the connection and the model),
  `AGY_LLM_GATEWAY_API_KEY` (the runner key) and `AGY_CLI_DISABLE_AUTO_UPDATE=1` (`agyChatEnv` in
  `agy-env.ts`). No proxy and no `CLOUD_CODE_URL`. Without a pick, `agy` is not started and the
  reply says why.
- **Loopback only** (found live on Tony, 2026-12-20): `agy` calls a plain `http` gateway only on
  `127.0.0.1`. Pointed at the daemon's link address it never asked for the model list, so
  `session/set_model` failed with `Unknown model ID` for any model it does not know by heart. The
  measurements above all used a local fake, which is why they missed it. `agy-main.ts` now opens
  a small forwarder on `127.0.0.1` (`agy-loopback.ts`) that passes only the chat's path to the
  daemon, with the caller's own `authorization`, and adds no credential. Measured on Tony through
  it: the model list, then `gemini-4-hydrogen-sonar` answered through gateway.metro.box and
  Google.
- **Routing** (`runtimeSetupFor` in `apps/daemon/src/chat/runner-setup.ts`, `placeOf` in
  `chat/runtime.ts`, shared with Codex): a chat goes to `agy` whenever its pick (else the route's
  first model) is on a `gemini` connection and the daemon has a runner; no sign-in is checked.
  **The model and the account are in `agy`'s address**, so a process is bound to them
  (`ChatProcess.bound`): another Gemini model or account retires the process, and the next one
  loads the same conversation (`session/load`) on the new address.
- **One runtime type for the runner** (`RunnerRuntime` and `RuntimeSetup` in
  `@metro-labs/core/runner-link`, `ChatRuntime` in the daemon: `claude`, `codex` or `agy`), one
  place decision, one history route (`POST /api/agents/chats/history`) and one session prefix
  rule (`chatSessionIdOf` takes `codex:` and `agy:`). Codex's `codex` setup field became
  `runtime` and its variables `METRO_RUNNER_PICK` and `METRO_RUNNER_EFFORT`.
- **An Ask inside an `agy` chat now reaches the person**: `agy` sends no tool-use id, so a chat
  MCP call without one finds its askers by the session's turn stream (`askersOfStream` in
  `chat/turns.ts`, `callAskers` in `mcp-server/chat-askers.ts`): the one author of the current
  turn, never an outsider, and only for an `agy` process.
- The rest as designed: one folder per chat, ACP, the permissions, the rules first, the lines and
  the image share. Part A's sign-in and proxy were removed on 2026-12-22; no chat used them.

### Differences from the design

- **No Google login and no proxy for the chats**, and no not-signed-in line: a Gemini chat goes to
  `agy` as soon as the agent has a runner.
- **Usage is the gateway's**: one row per call, with the tokens of `usageMetadata`, and a 429
  holds the model. There is still no fallback: the chat's model is the only one `agy` reaches.
- **A model change is a new process**, not `session/set_model`, since the model is in the
  address.

### Not verified

- **Whether Google takes these calls**: the gateway wraps `agy`'s Gemini API body in Cloud Code's
  envelope and sends it with the connection's token. Cloud Code may refuse the `labels` field,
  and `agy`'s own system prompt goes without Antigravity's system prefix. The first chat on Emma
  shows it.
- **A live run** on Emma's runner and the real gateway.
- **`search_web`'s result** shows as empty in the chat's tool part (`agy` reports no text for
  it).

### Left as limits

- No memory routine tool, workers or live activity in `agy` chats. `share_file`, `rename_chat`
  and `chat_tags` came on 2026-12-21 (see Chat tools in Codex and agy chats).
- An effort the chat model's id already fixes (`gemini-4-neon-low`) is refused by `agy` with one
  warn line, and the model keeps its own.
- After a 401, `agy` tries `GET <url>/v1/models`, which the daemon answers 404.

## Step 4 design (2026-12-20)

Codex answers metro.box chats from the runner sandbox, on Emma first. Its model calls go through
the daemon's `/gateway` and gateway.metro.box's `/v1/responses` (built 2026-12-19,
`docs/rules/MODELS.md`, Codex's own requests), so every call is a `model_calls` row and these
chats show on the Gateway page, as `agy`'s do since part B of step 3. Claude Code chats, the main session and the
memory routine stay on the box.

### What was measured (2026-12-20, Emma's runner, Codex 0.177.1)

`codex app-server` (JSON-RPC on stdio) in `runner-emma`, with a clean `CODEX_HOME`, one custom
provider `metro` at `http://10.250.0.2:8420/gateway/v1` (`wire_api = "responses"`, the runner key
in `x-metro-key` through `env_http_headers`), Metro's MCP server at `http://10.250.0.2:8420/mcp`
(the runner key through `bearer_token_env_var`, `x-metro-computer: codex`,
`default_tools_approval_mode = "approve"`), features `shell_tool` and `unified_exec` off, sandbox
`read-only`, approval policy `never`. Model `gpt-6.3-astra`, Emma's route's first model (her
Codex connection). Each call went runner, Emma's daemon, gateway.metro.box, ChatGPT.

| Turn | First text | Done | Input from the cache | Tool calls |
| --- | --- | --- | --- | --- |
| 1. Run `uname -a; whoami; pwd` | 2.50 s | 6.55 s | 20,639 of 20,764 (99.4%) | `bash`, 73 ms: `agent`, `/home/agent`, Emma's sandbox |
| 2. Read `/etc/hostname` | 6.00 s (after the tool) | 6.18 s | 20,841 of 20,902 (99.7%) | `read_file`, 50 ms |
| 3. List every tool | 2.15 s | 9.25 s | 20,899 of 20,933 (99.8%) | |
| 4. A new process resumes the thread | 2.36 s | 2.55 s | 20,930 of 21,317 (98.2%) | remembered turn 1 |

- **The tools**: every Metro tool (the computer's `bash`, `bash_output`, `bash_kill`, `read_file`,
  `write_file`, `edit_file`, `glob`, `grep`, `apply_patch`, `web_fetch`, the channel tools,
  `memory`, `skill`, `tool_search`, `tool_call`), plus Codex's own `web.run` (web search, run by
  OpenAI, so it works from the offline runner), `view_image`, subagents (`multi_agent_v1.*`),
  `request_user_input` and goals. No shell of Codex's own.
- **`/mcp` takes the key only as `Authorization: Bearer`**: the first run sent it in `x-metro-key`
  and every MCP call was 401.
- **Sessions**: one JSONL file per thread (`$CODEX_HOME/sessions/<y>/<m>/<d>/rollout-…-<thread
  id>.jsonl`), appended, 64 KB after three turns, like Claude Code's transcripts.
- Codex warns that `bubblewrap` is missing; it needs it only for its own shell, which is off.
- What it compares with: Emma's chats run in Claude Code today, translated to ChatGPT by the
  gateway, where the cache share was 10 to 13% on Continue with ChatGPT and 58 to 94% on code
  sign-in connections (`docs/rules/MODELS.md`). The same chats are measured both ways before it
  reaches another agent (below).

### Which chats go to Codex

- A chat goes to Codex when its model is on a `codex` connection (the chat's own pick, else the
  agent's route's first model) and the agent has a runner (`runner-on`).
  `takes` in `boot.ts` becomes that test; every other chat stays where it is.
- The runtime is fixed when the chat process starts. A switch between a Codex model and another
  provider's model in the same chat starts a new session given the chat's visible messages
  (`docs/NATIVE-RUNTIMES.md`, Decision 2); a switch between two Codex models stays live (the model
  goes on each turn).
- **No fallback inside a Codex session**: `/v1/responses` tries no other model, so a used-up plan
  answers with the gateway's sentence for a chat pick, and the person can pick another model in the
  chat. The box cannot choose around it in advance: holds live in gateway.metro.box's memory, not
  on the box. Before Codex chats reach an agent with a working fallback, the daemon reruns that
  turn in Claude Code on the route's next model (Decision 12).

### The Codex chat process

- The setup line gains `runtime: 'codex'`; the runner starts `codex-main.ts` (new,
  `packages/sdk-runner`) instead of `chat-main.ts`. The lines both ways stay the same (`turn`,
  `answer`, `stop`, `end` in; `took`, `part`, `delta`, `done`, `session`, `idle` out), so
  `ChatTurns`, kept sessions, stop and the time limits stay in the daemon.
- **One `codex app-server` per chat process**, in one folder per chat under the runner's home
  (`<runner home>/codex/<chat id>`, its `CODEX_HOME`), so no setting or MCP server of another chat
  or of a person's own Codex is ever read. The process writes that folder's `config.toml` at start
  with the settings measured above; the runner key goes only in the process environment, never in
  a file.
- **Headers**: the provider sends `x-metro-key` and the chat headers a Claude Code chat sends on
  its model calls (`chat-headers.ts`): `x-metro-chat`, so each `model_calls` row names the chat,
  and `x-metro-model: <connection id>/<model id>`; the MCP server gets the bearer,
  `x-metro-chat`, the process's `x-metro-turn-stream` and `x-metro-computer: codex`. **The body's
  model stays Codex's plain model id** (`gpt-6.3-astra`), so Codex keeps its own model metadata
  (context window, tools); the gateway reads the account from `x-metro-model`, its documented
  fallback when the body's model has no `<connection id>/` prefix.
- **Metro's chat rules** go in `thread/start`'s `developerInstructions`, never in place of Codex's
  own system prompt. The effort (the chat's pick, else the route's) goes on each `turn/start`.
- **Turns**: `turn/start` with the text and the turn's images inline (`{type: 'image', url:
  'data:…'}`); a message that arrives during a turn goes in with `turn/steer`; `stop` is
  `turn/interrupt`; `thread/resume` reopens a known thread in a new process.
- **Lines**: `item/agentMessage/delta` becomes `delta`; a completed `mcpToolCall` becomes a `part`
  named `mcp__metro__<tool>`, as Claude Code chats show tools, and a `webSearch` a `part` too;
  `turn/completed` becomes `done` with the tokens of the last `thread/tokenUsage/updated`; an error
  or a process that dies becomes `done` with the error.
- **Codex's own tools**: `web.run` (search, Decision 11), `view_image` and its subagents
  (`multi_agent_v1`, Decision 10) stay; `request_user_input` and goals are off. A subagent runs in
  the same `app-server` with the same settings, so it reaches only Metro's tools and the computer,
  and its tool calls become `part` lines like the main thread's.

### Sessions and usage

- `chats.session` holds `codex:<thread id>`, so a Claude Code session is never resumed in Codex or
  the reverse. The rollout file is appended like Claude Code's transcripts, so it reaches the daemon
  the way the runner's transcripts do (step 2) and is saved in Metro's sessions; a thread the
  runner lost starts again from the chat's visible messages.
- **Usage is the gateway's**: one `model_calls` row per request with the chat, the tokens of
  `response.completed` and the cache read, the usage windows and the used-up plan holds, as for
  every ChatGPT call today.

### What Codex chats lack at first

- Claude Code's background workers as the chat shows them (the `workers` line and their posts,
  `WorkBook`): Codex's subagents work, but the chat sees only their tool calls. Also live activity,
  voice, the main session, a fallback to another provider's model inside a session (Decision 12),
  and Claude Code's own permission prompts (Codex asks none; Metro's policies still ask through the
  daemon and mcp.metro.box).

### Measured before it reaches another agent (Decision 7)

- On Emma, the same ten real chat tasks on `gpt-6.3-astra`, in Claude Code on the box (today) and in
  Codex in the runner: time to the first text and to the answer, tool calls, the cache share
  (`model_calls`), and whether every Metro and computer tool worked. It goes further only if every
  tool works and the first text is not slower.

### Server changes

- None: the runner image ships Codex 0.177.1 and Emma's link, runner and timer exist. **The image
  pins Codex** (`CODEX_VERSION` in `deploy/runner/Dockerfile`) because `codex app-server` is marked
  experimental; a new version is measured before the pin moves.

### Answered (Less, 2026-12-20)

1. **Codex's subagents are on from the start** (Decision 10).
2. **Codex's web search stays** (Decision 11): nothing on the computer searches.
3. **A used-up plan shows the gateway's sentence at first**; the rerun in Claude Code on the next
   model comes before Codex chats reach an agent with a working fallback (Decision 12).

## Step 4 as built (2026-12-20)

Checked on a Mac with the real Codex 0.177.1 against a fake Responses server and a fake MCP server
(no usage spent); not yet on a runner, the real gateway or Emma.

- **Routing** (`runtimeSetupFor` in `apps/daemon/src/chat/runner-setup.ts`, `placeOf` in
  `chat/runtime.ts`): a chat goes to Codex when the daemon has a runner (`/etc/metro-runner-url`
  and the runner key, `RunnerSpawner.configured`) and the chat's pick is on a `codex` connection,
  else, with no pick, the route's first model is. A pick on another provider, or on a connection the
  setup does not have, stays on the box. The setup line carries
  `runtime: {name: 'codex', pick, effort?}` (`RuntimeSetup` in `@metro-labs/core/runner-link`):
  `effort` is the route's `main` effort (`low` by default; `asked` sends none). The runner starts
  `codex-main.ts` for it, with `METRO_RUNNER_PICK` (`<connection id>/<model id>`) and
  `METRO_RUNNER_EFFORT` (`runtime-env.ts`); a later Claude Code setup on the same runner clears
  both. A process started
  ahead is reused only for the same setup line.
- **The runtime is fixed per chat process** (`ChatProcess.runtime`): a message whose runtime differs
  from the live process's waits in the queue, the process retires (it takes nothing more) and ends
  once quiet (no turn, no worker, no job), and a new process of the other runtime answers it. Two
  Codex models share one process: a turn on another Codex pick sends `<connection id>/<model id>`
  as `turn/start`'s model, which the gateway reads before the provider's header.
- **Sessions**: `chats.session` holds `codex:<thread id>` (`chatSessionIdOf`, `codexThreadOf` in
  `@metro-labs/core/session-paths`), accepted by `POST /api/agents/chats/session` and read back by
  every daemon from this one. A Claude Code session is never resumed in Codex or the reverse
  (`firstLine` in `chat/runtime.ts` sends `resume: null` then). **The chat's visible messages**
  (`POST /api/agents/chats/history`, the last 40 before the message, text cut at 4,000 characters,
  tool names only) go in the first turn line as `history` when a chat moves between the two, and on
  every Codex start with a known thread, where `codex-chat.ts` uses them only when
  `thread/resume` fails. A failed read starts the session without them (one warn line). The
  process puts them before the person's text in a `<chat-history>` block (`chat-history.ts`).
  Changed on 2026-12-22: each runtime keeps its own session, a switch back resumes it with the
  messages it missed, the history is larger and carries tool calls, and a failed read on a switch
  refuses the message (`docs/rules/SDK-RUNNER.md`, A chat keeps a session on each runtime).
- **The rollout is not saved in Metro's sessions yet** (a change from the design): the page's
  transcript parser (`@metro-labs/core/transcript`) reads only Claude Code's lines, so a rollout
  would show as an empty session, and saving it needs an api.metro.box decision. The runner's
  `TranscriptMirror` ignores a `codex:` session, so the rollout stays in the runner's volume
  (`<runner home>/codex/<chat id>/sessions/`). A thread the runner lost starts again from the
  chat's visible messages.
- **The process** (`packages/sdk-runner/src/codex-*.ts`): one `codex app-server` per chat process
  in `<runner home>/codex/<chat id>` (its `HOME` and `CODEX_HOME`, folders 0700, `config.toml`
  0600 without the key; a chat with no id gets `once-<id>`), started in that folder's `work`. The
  environment is `PATH`, `HOME`, `CODEX_HOME`, `TMPDIR` and `METRO_RUNNER_KEY` only. The config is
  the measured one plus: `goals` off, `request_user_input` off
  (`[tools.experimental_request_user_input] enabled = false`), skills instructions and bundled
  skills off, analytics off, `history.persistence = "none"`. Headers as designed (`x-metro-chat`,
  `x-metro-model` on model calls; the bearer, `x-metro-chat: 1`, `x-metro-computer: codex` and
  `x-metro-turn-stream` on MCP calls). Metro's prompt, the agent's memory and `CODEX_CHAT_RULES`
  (`chat-rules.ts`, the Claude Code chat rules without its tools, plus: wait for subagents in the
  same turn, a message sent mid-turn joins the turn, `share_file` takes an absolute path, `view_image`
  cannot open the computer's files) go in `developerInstructions`.
- **Turns** (`codex-chat.ts`): `turn/start` with the text and inline images, the effort mapped
  `low`, `medium`, `high`, `max` to `xhigh`. A message that arrives during a turn of the same choice
  goes in with `turn/steer`; its reply waits for the turn's end, and a reply that had not spoken yet
  says `Metro: the agent answers this message together with the next one, below.`. Another choice
  waits for the next turn. `stop` drops waiting messages and sends `turn/interrupt`; a background
  job's end is one more turn whose answer is a post. A turn that ends without text gets one nudge
  turn. Tool calls become `part` lines (`mcp__metro__<tool>`, `WebSearch`, `spawn_agent`,
  `wait_agent`), each Metro call a `call` line with the item id, which Codex sends as the MCP
  call's `_meta.callId`, so the daemon ties an approval to the turn (`toolUseOf` in
  `mcp-server/chat-askers.ts`). A subagent's work after the main turn ended goes to a post. A
  gateway refusal shows its sentence (`readableError`); a Codex process that dies ends every open
  reply with an error.
- **Tests**: `packages/sdk-runner/test/codex-chat.test.ts` (with `fake-codex.ts`, a scripted
  app-server), `apps/daemon/test/chat-codex.test.ts`, `packages/core/test/runner-link.test.ts`,
  and cases in `chat-runner.test.ts`, `chat-marks.test.ts`, `runner-service.test.ts` and
  `apps/api/test/agent-sessions-api.test.ts`.
- **Not in Codex chats yet**: `memory_routine` (a chat session's own tool of the Agent SDK
  runner), the `workers` line, reasoning notes, live activity, voice and a fallback inside a
  session.

### Chat tools in Codex and agy chats (2026-12-21)

Less's report: an agent in a Codex chat said it could not send a picture, while a Claude chat
could. Decision 7 says no tool is lost, so Codex and `agy` chats get `share_file`, `rename_chat`
and `chat_tags` (Less: "All three, one way").

- **The daemon serves them** on `/mcp` (`apps/daemon/src/mcp/chat-tools.ts`), listed, always
  loaded and `UNGATED`, only in a chat session whose `x-metro-computer` is `codex` or `agy`
  (`servesChatTools` in `@metro-labs/core/chat-tools`) and that names its turn stream. A Claude
  chat sends `base` and keeps its own in-process tools; a call there is an unknown tool. Codex and
  `agy` reach them through the `metro` server they already use, so one build covers both.
- **The chat comes from the turn stream** (`chatOfStream` on `ChatTurns`); a stream whose chat is
  not open answers that nothing changed. `rename_chat` and `chat_tags` call metro.box like the
  `{t: 'title'}` and `{t: 'tags'}` lines (`postChatTitle`, `postChatTags`), and wait for it, so a
  refusal reaches the model in metro.box's words. `chat_tags` takes an empty text to remove a
  status or a priority (no `null` in the schema, which Gemini may refuse).
- **`share_file` takes an absolute path** and checks it as the agent (`checkHomeFile` in
  `agent-user/home-fs.ts`: it exists, a link stays in the home, a regular readable file, 64 MB at
  most), then answers `Shared <name>.`. The runner process, not the daemon, places the file: when
  a `share_file` call of the `metro` server ends with that answer, Codex (`codex-items.ts`) and
  `agy` (`sharedByCall` in `agy-tools.ts`, once per call id) keep the next part index and write
  `{t: 'share', r, n, path, name, type}`, the line a Claude chat writes. The daemon copies it as
  the agent as before, so the file lands right after its tool part.
- **One copy of the texts**: the descriptions, the refusals, the name and type rule and the answers
  live in `@metro-labs/core/chat-tools`, used by the Claude chat tools and the daemon's.
- **Tests**: `apps/daemon/test/chat-tools.test.ts`, `packages/core/test/chat-tools.test.ts`, and a
  share case each in `codex-chat.test.ts` and `agy-chat.test.ts`.

## Step 5 design (2026-12-21)

Claude Code chats can already run in the runner sandbox: step 2 built the computer mode (Claude
Code's machine tools off, Metro's computer on, `chat-turn.ts`), and the runner
service starts `chat-main.ts` for a setup with no runtime. Boot sends only Codex and `agy` picks
there (`takes` in `boot.ts`). Step 5 measures Claude Code both ways on Emma and Tony before any
Claude chat moves. Nothing changes for any agent in this step: no routing change and no setting (there is no
runner switch, `docs/rules/REMOVED.md`).

### What the agent uses (Emma, the last 7 days)

Tool calls in Emma's session files changed in the last 7 days (214 files, main session and chats),
counted by name only:

| Tool | Calls | In the runner |
| --- | --- | --- |
| Bash | 16,642 | `bash` |
| Read | 9,640 | `read_file` |
| Edit, Write | 2,187, 684 | `edit_file`, `write_file` |
| `skill`, `skill_file`, `skill_save` | 1,582, 42, 23 | unchanged (the daemon's `/mcp`) |
| `tool_call`, `tool_search` | 843, 472 | unchanged |
| SendMessage | 319 | **was missing** from the runner's list (kept since 2026-12-21) |
| ToolSearch, Agent, WebSearch, AskUserQuestion | 220, 186, 61, 2 | kept |
| `memory` | 182 | unchanged |
| WebFetch | 127 | `web_fetch` |
| `share_file`, `rename_chat`, `chat_tags` | 95, 1, 1 | unchanged (the chat's own tools) |
| TaskStop | 54 | kept |
| ListAgents | 6 | off everywhere since 2026-12-28 (`own-workers.ts`) |
| Glob, Grep, Monitor, NotebookEdit | 0 | the agent searches with Bash |

### What must change before measuring

1. **SendMessage and ListAgents join the runner's tools** (ListAgents is off again, on the box too,
   since 2026-12-28: a session writes only to its own workers). They touch no machine (SendMessage writes
   to a worker or a session, ListAgents lists them), and Emma sent 319 messages to her workers in
   a week: a move without them loses a tool (Decision 7). **The list becomes Claude Code's tools of
   a chat on the box minus the machine tools.** Built (2026-12-21): the runner no longer names the
   tools it keeps; it turns off `MACHINE_TOOLS` by name (`disallowedTools`), which are the eight
   above plus Monitor, EnterWorktree and ExitWorktree (all three act on the runner's own machine).
   `computer-mode.test.ts` checks that the runner turns off exactly those on top of the box's list,
   and that every tool of the pinned Claude Code (2.1.290, read from the SDK) is either a machine
   tool or named as kept, so a new Claude Code that adds a tool fails the test until someone decides.
2. **The Memory routine stays on the box** until the memory routine moves (the last surface,
   design point 8): its turn calls the chat session's `memory_routine`, which runs the box's
   launcher, and answers in the runner that it is not set up (Step 2 as built, limits).
3. **Monitor stays a limit**: no session used it this week, and a background command's end
   already reaches the session as a job event (Step 2 as built).
4. **Workers with the computer** (open question 1) are measured, not assumed: task 8 below.

### The measurement

- **`scripts/sdk-runner/chat-compare.ts`**, outside the gate like `runner-check.ts`, run as `metro`
  in Emma's sandbox, then in Tony's (Decision 17). Each run starts one chat process through the two paths the daemon uses:
  `spawnChatTurn` (Claude Code on the box, as the agent, with its own tools) and the
  `RunnerSpawner` with no runtime (Claude Code in the runner, with the computer). Same model (the
  Claude model of the agent's Anthropic connection), same effort, a new session for each run. The runs
  name no metro.box chat, so nothing shows in the agent's chats; each model call is a `model_calls` row
  without a chat.
- **Ten tasks shaped like that use** (Decision 15), with no side effect outside a scratch folder
  (`/home/agent/work/chat-compare`, made and removed by the script as the agent):
  1. **Shell**: the five largest files in the folder, with their sizes.
  2. **Read**: a 300-line text file summed up in three lines.
  3. **Edit**: one value changed in a JSON file, and the new line shown.
  4. **Search**: which files mention a word, with line numbers.
  5. **Background**: `sleep 20; echo finished` started in the background, and its end reported.
  6. **Image**: a small PNG made with Python, and its colour named (an image read back).
  7. **Web**: the title of https://example.com, fetched.
  8. **Worker**: a worker counts the lines of the folder's files, then gets one more instruction
     through SendMessage.
  9. **Skill**: one of the organization's skills loaded, and its first step named.
  10. **Connector**: `tool_search` for a read-only tool, then one `tool_call` (a tool with no Ask
      rule, so nothing waits on metro.box).
- **Three runs a task on each side** (60 short turns an agent). Each turn records the time to the first
  delta and to the end, the model calls, the tool calls and the failed ones, the input tokens and
  the cache share (from `model_calls`), and whether the answer holds the task's expected marker.
  The computer calls of the runner side give their p50 and p95.
- **As built** (`chat-compare.ts` and `chat-compare-tasks.ts`, 2026-12-21), five points differ from
  the plan above, then the settings:
  - **Task 5 waits inside the turn** on both sides ("wait until it ends"). A background command's
    end reaches a runner chat only through the daemon's own list of chat processes (`jobEnded` in
    `chat/turns.ts`), and a process the script starts is not on it, so a turn that ended before the
    command would never hear of it. The check also asks that the answer came after the 20 seconds.
    Claude Code on the box may still end the turn at once and post the output once its own
    background shell ends, which is how a box chat behaves today, so for this task the script
    waits up to 60 seconds after the turn for that later post.
  - **Task 6's PNG is made by the script** (a plain colour, picked at random each turn), so the
    model only reads it back and names the colour; nothing depends on Python on the box.
  - **Tokens and model calls come from the session files**, not `model_calls`: the runs name no
    chat, so their rows could not be told from the main session's. Each assistant message counts
    once (input, cache reads and cache writes), workers included. The box's session files of these
    runs are read and removed as the agent right after each turn (only the run's own session id,
    a UUID); the runner's go to a temporary folder. Tool times come from the same files (the
    tool call's time to its result), on both sides.
  - **The box's agent definitions reach runner chats** (2026-12-22, after the first run on Tony):
    on the box a chat's Claude Code also loads the agent's `~/.claude/agents` (Metro's `worker`)
    and its settings env, and the runner had neither, so the model could not hand work to the
    `worker` there. The daemon now sends them with each runner setup, plain fields only (see
    `docs/HISTORY.md`, 2026-12-22), and Tony is measured again with them. The script sends them
    too (`COMPARE_AGENT_FILES=0` leaves them out). **`MAX_MCP_OUTPUT_TOKENS` crosses only at
    25,000 or more** (found in the second run on Tony, 2026-12-22): Tony sets 8000 to keep
    connector answers short, and in the runner every machine tool is an MCP tool, so 8000 also cut
    `read_file`, which the box's own Read never hits (read turns took 9.5 s instead of 4.8 s, with
    an extra `bash` to read the rest). Below 25,000 (Claude Code's default, and Read's own cap)
    the runner keeps the default. `BASH_MAX_OUTPUT_LENGTH` no longer crosses: it does nothing
    where Bash is off.
  - **Tasks 9 and 10 time the tool, not a person's rights.** In a chat, the people a reply
    answers decide which skills and connectors the agent may use, and the daemon learns them
    from its own chat turn (`noteAsked` in `chat/askers.ts`), which a process the script starts
    cannot claim. So both sides get mcp.metro.box's answer for a chat with nobody in it (only
    `stage` and `memory`, no connector), and these two tasks pass when the tool was reached and
    answered. Their use with a person's rights is checked in a real metro.box chat.
  - Settings: `COMPARE_MODEL` (`<connection id>/<model>`, else the first Anthropic connection of
    the box's `model.json`), `COMPARE_EFFORT`, `COMPARE_RUNS` (3), `COMPARE_TASKS`,
    `COMPARE_SKILL` (task 9, skipped when unset), `COMPARE_TOOL` and `COMPARE_TOOL_GOAL` (task 10,
    skipped when unset), `COMPARE_SHOW=1` to print a failed answer. It prints one JSON line a turn
    and a summary; it prints no answer by default and no credential ever.

### The bar (Decision 7)

- In the runner, every task answers right, every tool in the table works (SendMessage
  included) and no more tool calls fail than on the box.
- The p50 time to the first delta and the p50 time to the end, over the ten tasks, are not slower
  in the runner, on each agent (Decision 16).
- If it passes, step 6 sends every Claude chat of an agent with a runner there (the Memory routine
  excepted) and removes the box path for those chats. If it fails, the numbers show where the time
  goes; that is fixed and measured again before anything moves.

### Server changes

- None: Emma's and Tony's runners run the same version as their daemons. The script goes in as one file
  (`bun build --target=bun`), like `runner-check.ts`.

### Answered (Less, 2026-12-21)

1. **The ten made-up tasks** above, shaped like Emma's use, with no side effect (Decision 15).
2. **Not slower** is the bar (Decision 16).
3. **Emma and Tony** both run it (Decision 17).

## Decisions

1. **Gemini's login** (Less, 2026-12-19): "Allow the login on the box". With this plan, the box
   means the agent's runner sandbox, out of the agent's reach.
2. **The computer offers bash and file tools** (Less, 2026-12-19): all run in the agent's sandbox
   only; models edit far more reliably with an edit tool than with shell commands.
3. **One runner sandbox per agent** (Less, 2026-12-19, after the measurements): about 12 MB each,
   and each organization's logins stay apart.
4. **Step 1 starts once this page is merged** (Less, 2026-12-19).
5. **The plan's additions** (Less, 2026-12-19): the runner service with the turn's files, the richer
   computer tools (images and PDFs, the working folder, background jobs, `apply_patch` for Codex),
   only the machine tools off, the measurement before Claude Code moves, and one release moving
   everything.
6. **`agy` goes first** (Less, 2026-12-19), then Codex, then Claude Code if the measurements are
   good. Claude Code and Codex hold no login on the box, so moving them first would protect
   nothing.
7. **Faster, as free, no tool lost** (Less, 2026-12-19): every move is measured and ships only if
   it is faster and every tool the agent has today still works (see Faster, as free, no tool lost).
8. **`agy` keeps Google search and image generation** (Less, 2026-12-20): `search_web` and
   `generate_image` stay in the custom agent's `tools` if they work through the four hosts;
   every other `agy` tool is off.
9. **`agy` chats start without background workers** (Less, 2026-12-20), on Emma first; step 3 is
   built once this design is merged.
10. **Codex chats start with Codex's subagents on** (Less, 2026-12-20).
11. **Codex keeps its web search** (Less, 2026-12-20): `web.run`, run by OpenAI.
12. **A used-up ChatGPT plan** (Less, 2026-12-20): on Emma the chat shows the gateway's sentence;
    the daemon reruns the turn in Claude Code on the route's next model before Codex chats reach
    an agent with a working fallback.
13. **Codex conversations stay in the runner for now** (Less, 2026-12-20): each one is a file in
    the agent's runner folder, backed up with the server every night, and not saved to Metro's
    sessions; the chat shows every message as usual, and a lost conversation restarts from the
    chat's visible messages. The page may learn Codex's format later.
14. **`agy` chats use `agy`'s LLM gateway mode** (Less, 2026-12-20), not `CLOUD_CODE_URL`: every
    model call goes through the daemon and gateway.metro.box with the organization's Gemini
    connection, and `agy` holds no Google login (Step 3 as built, part B).
15. **Claude Code is measured on ten made-up tasks** (Less, 2026-12-21), shaped like Emma's use
    and with no side effect, not on replayed real chats (Step 5 design).
16. **Claude Code chats move if the runner is not slower** (Less, 2026-12-21): p50 time to the
    first delta and to the end, with every tool working.
17. **Emma and Tony both run the measurement** (Less, 2026-12-21).
