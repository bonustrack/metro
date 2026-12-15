# Agent memory in Metro's database (plan, 2026-12-02)

Each agent's memory moves from its box (Claude Code's auto memory folder,
`~/.claude/projects/-home-agent/memory/`) into api.metro.box's Postgres, as skills did
(`docs/ORG-SKILLS.md`). It follows the Memory section of `docs/HOSTED-AGENTS.md`, with the box's
daemon in the host manager's place, so the same tables serve hosted agents later.

## Decisions (Less, 2026-12-02)

- **Postgres is the single source of truth.** A box holds a read-only copy rebuilt from it (until
  2026-12-06: see The box keeps no copy).
- **The agent writes through Metro's memory tools**, which save to the database first; a write
  based on an older version is refused. It reads its notes from the local copy with Claude Code's
  own `Read`, `Grep` and `Glob`, so reading stays fast and works offline.
- **Members read, admins edit** on metro.box, as for skills.
- **Every version of every note is kept**, so a bad edit can be undone.
- **1 MB a note, 24 MB an agent** for current versions, and **24 MB of old versions an agent**, the
  oldest dropped first. Notes over the limits stay on the box and are listed as not moved.

## Today (measured 2026-12-02)

| Agent | Notes | Size | Biggest note |
|---|---|---|---|
| Emma | 666 | 8.8 MB | 4.2 MB |
| Lisa | 248 | 1.2 MB | 29 KB |
| Tony | 165 | 687 KB | 289 KB |
| Chen | 106 | 278 KB | 25 KB |
| Rosa | 84 | 137 KB | 11 KB |
| Andy | 82 | 108 KB | 4 KB |
| Alice | 42 | 59 KB | 11 KB |
| Pat | 28 | 48 KB | 9 KB |

Writers today: the agent's workers (Claude Code `Write`/`Edit` on the folder), the daily memory
routine (`metro memory`, cron, no Bash, no metro MCP server), and admins on the page
(`/api/claude/memory…` on the box). Claude Code loads `MEMORY.md` (the index) at session start.

## Data (api.metro.box, one migration)

- `memory_notes`: id, owner, agent (cascades), `path_hash` (an HMAC of the path with a key derived
  from `METRO_CONNECTORS_KEY`, unique per agent, so a lookup never opens a path), `path` sealed,
  `revision` (current), `size`, `deleted` (a deletion is a version, so it can be restored),
  `updated_at`, `updated_by` (a person's id, else null) and `updated_kind` (`agent`, `routine`,
  `person`, `import`).
- `memory_revisions`: note, revision, `content` sealed (`metro-memory/v1`, additional data the
  owner, agent, note and revision), size, sha256, `created_at`, by, kind. Never rewritten.
- Paths follow today's rules (`claude/files.ts`: folders up to 5 deep, no leading dot, no `..`,
  the memory file pattern); the root `MEMORY.md` is the index and an ordinary note.
- Limits: 1 MiB a note, 24 MiB of current content an agent, 5,000 notes an agent. Old versions
  have their own budget of 24 MiB an agent (Less, 2026-12-02): past it the oldest old versions are
  dropped, never a note's current version, so an agent rewriting a big note in a loop cannot fill
  the database.

## api.metro.box

Page routes (bearer; reads any member, writes admin; every answer for the agent's organization):
- `GET /api/agents/<id>/memory`: the notes (path, size, revision, updated, by, deleted) and the
  usage.
- `GET /api/agents/<id>/memory/<note>`: text and its versions, each with who wrote it (`origin`,
  `thread`, `keyLabel`, since 2026-12-06); `GET …/versions/<n>`.
- `GET /api/agents/<id>/memory/usage?days=7|30`: reads and writes per UTC day, and each live
  note's reads and last read (2026-12-06, step 3 of `docs/MEMORY-OVER-MCP.md`).
- `PUT /api/agents/<id>/memory/<note>` `{text, revision}` (409 on a stale revision), `POST
  /api/agents/<id>/memory` `{path, text}`, `DELETE …/<note>` `{revision}`, `POST …/restore`
  `{revision}`, `POST …/move` `{path}`.

Agent routes (signed `MetroAgent`, the agent's own memory only):
- `POST /api/agents/memory/sync` `{have}`: the set's hash, then only what changed since `have`
  (paths, revisions, contents), so the box keeps its copy current.
- `POST /api/agents/memory/write` `{path, text, revision?}`: a new note when no `revision`, else
  only if `revision` is still current. `POST …/edit` `{path, old, new, all?}` applies to the
  current version (no stale check needed; refused when `old` is not found exactly once). `POST
  …/delete`, `POST …/move`.
- `POST /api/agents/memory/import`: once per agent (kept in a table, like `skill_imports`).

## The box

- **Memory tools** on the `metro` MCP server: `memory_write`, `memory_edit`, `memory_delete`,
  `memory_move`, in the `write` group, forwarded to the agent routes. Each answer carries the new
  revision, and the daemon writes the note into the local copy at once.
- **The local copy** is a folder Metro owns that the agent can read and not write (the skills
  release pattern: `/var/lib/metro/memory/`, 755 folders, 644 files), refreshed by `memory/sync`
  every minute and after every write, written atomically.
- **Claude Code**: auto memory is turned off (`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` in the runner's
  environment); the runner adds the memory folder's path, `MEMORY.md` and the memory rules (write
  with the memory tools, read with `Read`, `Grep`, `Glob`) to the system prompt. Not the Cowork
  variables (`CLAUDE_COWORK_MEMORY_*`, seen in the binary): internal, they may change.
- **The `memory` skill** says the same: a box gets the frozen `packages/cli/skills/MEMORY-COPY.md`
  until it forwards mcp.metro.box's `memory` tool, and access keys get `MEMORY.md`, written for that
  tool (step 2 of `docs/MEMORY-OVER-MCP.md`). Since 2026-12-05 it is one of Metro's own skills served
  by mcp.metro.box with `skill` (`docs/SKILLS-OVER-MCP.md`, step 3b), never written to a box, so an
  edit needs no hash.
- **The memory routine** gets an MCP server with the memory tools only (Less, 2026-12-02), still no
  Bash and no other metro tool: it changes the rule "no metro MCP server" and keeps its intent,
  nothing that can message or act outside memory.
- **The one-time move**: the box sends every note (paths and texts) to `memory/import`; notes over
  1 MB, or past 24 MB, are refused and listed. Once the copy is loaded and matches, the old folder
  goes to `~/.metro/memory-before-move/` in Metro's folder (kept, not deleted), and refused notes
  move to `~/memory-not-moved/` in the agent's home, readable by the agent and named on the page.

## The page

- Memory › Notes reads api.metro.box (it works while the box is down), with the folder browser as
  today; a note page shows its text, who changed it and when, and its versions; admins edit,
  delete, move and restore; members read.
- An agent whose memory Metro has not set up shows one sentence saying so; the box pages went in step 3.
- Since 2026-12-06 (step 3 of `docs/MEMORY-OVER-MCP.md`): each version names who wrote it, the note
  page says how often it was read, the root of Notes shows reads and writes per day, the most read
  notes and those not read in 30, 60 or 90 days, and an agent without a server has the same pages
  in its own Memory tab. See `docs/rules/APP.md`.

## Steps

1. **Data and page**: migration, page routes, agent routes, import route, the page reading
   api.metro.box. Boxes untouched; an agent shows its database memory once it has moved.
2. **The box** (a release): memory tools, the local copy, the runner's prompt, the skill, the
   routine, the one-time move. One box first.
3. **Cleanup** once every box moved: the box's memory routes and the old page paths. Done on 2026-12-03,
   see What step 3 removed.

## What step 1 built (2026-12-02)

Built: migration `0042_agent_memory` (`memory_notes`, `memory_revisions`, `memory_imports` and the
sequence `memory_notes_seq`), the store (`apps/api/src/db/memory.ts`), the page and agent routes
(`apps/api/src/memory/`), the path rules (`@metro-labs/core/memory-path`) and the set hash
(`@metro-labs/core/memory-set`) the box will share, the client (`@metro-labs/client/api/agent-memory`)
and the page (`apps/app/src/components/Memory.tsx`, `components/memory/`). Routes and shapes are in
`docs/rules/HTTP-API.md`, the pages in `docs/rules/APP.md`. Where it differs from the plan:

- **The tables are `apps/api`'s**, like skills and chats: only api.metro.box reads them. When memory
  for agents without a server reaches mcp.metro.box, the table definitions move to
  `packages/connectors` with no migration. They did on 2026-12-06, with the store and the write core
  (`@metro-labs/connectors/db/memory-schema`, `db/memory`, `memory-save`), and migration
  `0046_memory_over_mcp` added each version's writer and `memory_reads` (step 1 of
  `docs/MEMORY-OVER-MCP.md`).
- **More columns**: `memory_notes.seq` (from one Postgres sequence, taken under the agent's lock, so
  it only grows and is never reused), `memory_revisions.deleted` (a deletion has no `content` and no
  `sha256`), and `memory_imports` holds the owner, the import answer sealed (it names refused paths)
  and the two counts.
- **`<note>` in the page routes is the note id**; the list gives each note's id and path.
- **"Moved" is the import**: until `memory/import` ran, the list answers `moved: false` and every
  write, from the page or the agent, answers 409. An agent without a server has no import and counts
  as set up from the start (2026-12-06, `memorySetUp`). The page needs no `olderThan` gate: it follows
  `moved`, and only a box on the step 2 release imports.
- **One note per path, live or deleted.** A write at a deleted note's path is a new version of that
  note. A move is a version (the same text), so the note keeps its history; onto a deleted note's
  path, the text becomes that note's newest version and the old path a deletion. The same text
  makes no new version.
- **Old versions are also capped at 20,000 an agent**, so a small note rewritten in a loop cannot
  fill rows either. "Oldest" means replaced longest ago (the time of the next version), so a note
  deleted today keeps its last text even if it was written months ago. A deleted note with no
  version left goes too.
- **The agent routes**: `delete {path, revision?}`, `move {path, to, revision?}`, and every write
  takes `kind: 'agent' | 'routine'` (the daemon says which; default `agent`). Each answers the note in
  the sync shape, with its text, but not its `seq`: the box syncs after a write rather than move its
  cursor.
- **`sync {have}` takes a `seq`, not a hash**: the answer has the set hash (SHA-256 of the JSON of
  `[[path, sha256]...]` sorted by path, live notes only, which the box can compute from its folder
  alone), the changes since `have` in `seq` order (with `have` 0, the live notes only), 8 MiB of
  text per answer with `more`, and the `seq` to send next. A box whose copy's hash differs asks
  with 0.
- **The import** takes `{notes: [{path, text} | {path, size}]}`: a note the box knows is too big
  can be sent without its text. `MEMORY.md` first, then by path, each note that still fits is kept;
  refused (with a reason): not a note path, listed twice, over 1 MiB, no text, past 5,000 notes,
  past 24 MiB. 20,000 entries and a 48 MiB body at most.
- **An agent moved to another organization keeps its memory** (Less, 2026-12-02; it was first
  dropped like its chats). In the move's transaction (`moveAgentRows` in `db/servers.ts`, which
  calls `moveAgentMemory` in `apps/api/src/memory/move.ts`), every path, every version's text and
  the import answer are opened with the old owner's additional data and sealed again for the new
  owner, `path_hash` is computed again for the new owner, and `owner` changes on every memory row;
  `seq` and the revisions stay, nothing is written in the clear. A row that does not open fails the
  whole move (500, nothing moved, the agent stays where it was); without `METRO_CONNECTORS_KEY` a
  move of an agent that has memory is refused with the usual 503, and an agent with no memory
  moves as before.
- **The page** has no New note (the agent writes them); an old version opens below the list on the
  note page rather than at an address of its own; deleted notes are listed at the root of Notes.

The open questions of step 1 were answered by Less on 2026-12-02 and built in step 2, below.

## What step 2 built (2026-12-02)

The box side, in `apps/daemon/src/agent-memory/` (wired from `boot.ts`), the runner, the routine and
the page's restore.

- **The copy**: `/var/lib/metro/memory/notes/` (`memoryHome` in `agent-memory/home.ts`; `METRO_MEMORY_HOME`
  moves it, a box without an agent user uses `~/.metro/memory`), folders 755, files 644, each file
  written to `memory/.staging` (700) and renamed into place, so the agent reads every note and writes
  none. `closeMetroHome` leaves `memory` open and `openMetroHome` sets it to 755. Paths from
  api.metro.box are checked with `isMemoryPath` and each text against its size and SHA-256 before
  anything touches the disk; a note and a folder of the same path (both valid paths) leave the note
  out of the disk, never out of the hash.
- **The cursor and the manifest** live in Metro's folder: `<agents dir>/memory-copy.json` (`seq` and,
  per note id, the path, revision, SHA-256 and size; 0600), never in the agent view.
- **The sync** (`agent-memory/copy.ts`): every minute (`AgentMemory.care`), and 10 s after a change,
  `memory/sync {have: seq}`, page after page while `more`; a note is never replaced by a lower
  revision of itself, so a sync answer that crossed a tool's answer changes nothing. When the
  manifest's set hash differs from the answer's, it asks again with 0 once, writes every note, drops
  the notes it did not see and removes every file Metro did not write. At the first sync after a
  boot the disk is compared with the manifest and read in full when they differ. Any failure,
  `agent_key_missing` included, keeps the copy; an answer with `moved: false` touches nothing.
  Requests are spaced by a second (`MemoryApi`), so memory never spends the agent's 3,000 signed
  requests per 5 minutes that chat replies and the other loops share.
- **The memory tools** (`mcp/memory-tools.ts`, the change logic in `agent-memory/changes.ts`):
  `memory_write {path, text}` (a new note, or the whole text of a note; the daemon sends the
  revision the copy holds, so a change the copy has not seen is refused with the api's 409),
  `memory_edit {path, old, new, all?}`, `memory_delete {path}` and `memory_move {path, to}` (both with
  the copy's revision). Group `write`, `memory_delete` destructive, in `UNGATED` (no channel rule, no
  `approval` field), dispatched before the scope check like `tool_search` and `tool_call`, listed only
  once the memory moved (and then always loaded), and part of the tool schema signature. The answer
  names the revision and the copy's path; the note is written into the copy at once. A refusal is
  the api's own sentence as a tool error (limits, stale, not found, ambiguous edit); a path that is
  not a note path, a text that is not text or over 8 MiB, is refused before anything is sent.
- **The routine's own endpoint**: `POST /mcp/memory` (`mcp/memory-endpoint.ts`, mounted with the early
  routes) is a stateless MCP server (the SDK transport with JSON answers) that lists only the four
  memory tools and marks every call `kind: 'routine'` (since 2026-12-05 it also forwards a `skill`
  call to mcp.metro.box, unlisted, which `metro memory` uses to load the `memory` skill before
  Claude Code starts); `GET /mcp/memory/state` answers
  `{moved, dir}`. Both take the agent key through `authenticate()` (so never through the public
  address). The main session and chats call the same tools as `kind: 'agent'`. An agent can call the
  routine endpoint with its key, so `routine` says which door was used, not a proof.
- **The routine** (`packages/cli/src/memory.ts`, `memory-moved.ts`): it takes its lock, skips when no
  transcript changed, skips when its agent file has no key, then asks `GET /mcp/memory/state`: no
  answer means it skips (it never guesses
  and writes the old folder by mistake), a daemon without the route means not moved. Once moved it
  runs `claude -p` with `--tools Read,Glob,Grep`, allows only those and
  `mcp__metro__memory_write|edit|delete|move`, and `--mcp-config` with one server, `metro`, at
  `http://127.0.0.1:<port>/mcp/memory` and the header `authorization: Bearer ${METRO_MEMORY_KEY}`:
  Claude Code expands the variable from its environment, so the key is in no argument and no file
  (measured on the box's Claude Code, 2.1.287: the header arrived expanded, and a scripted model
  call to `mcp__metro__memory_write` ran under `dontAsk` and reached api.metro.box as `routine`; the
  model saw exactly `Read`, `Glob`, `Grep` and the four memory tools). Its environment also has
  `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` and `ENABLE_TOOL_SEARCH=false` (with `--tools` there is no
  `ToolSearch`, and the endpoint marks the tools always loaded anyway). After exit 0,
  `settleThroughMetro` moves finished workstreams with `memory_move` and fixes `MEMORY.md` with
  `memory_edit` (`all: true`), never by renaming files.
- **The runner and chats** (`packages/sdk-runner/src/memory.ts`): the daemon starts `metro agent` and
  `metro chat` with `METRO_MEMORY_COPY=<copy>` once moved (empty otherwise; `memoryCopyEnv` in
  `sessionEnv`), something Metro owns, never read from the agent's files. With it the runner and a
  chat get `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, the copy in `additionalDirectories`, and a `# Memory`
  section between the owner's prompt and the front (or chat) rules: the copy's path, the tools, the
  rules, and `MEMORY.md` as it was at start (200 lines and 25,000 characters at most, in a
  `<memory-index>` block a closing tag inside cannot end). Not in `MCP_INSTRUCTIONS`. Once moved the
  daemon also writes `autoMemoryEnabled: false` into the agent's `~/.claude/settings.json`
  (`withMemoryOff` in `claude/setup.ts`), so another Claude Code of the agent (a scheduled job)
  does not start a new folder either.
- **The skill** (`packages/cli/skills/MEMORY.md`) says where memory is in both modes and how to write
  it once Metro keeps it; its previous hash is in `PRIOR_MEMORY`.
- **The move** (`agent-memory/move.ts`, the switch in `claude/session-switch.ts`): it runs only while
  the session is stopped. The session watcher runs `switchStep` before each check: when the move is
  wanted and the session is down (about to start), it moves first; when the session runs, it waits
  while the agent works (`agentBusy`, 6 hours at most, the update restart's rule), then stops it,
  moves, and starts it again in the new mode, after a success or a failure and whatever the
  "Start by itself" switch says: a session the move stopped is owed one start, which the owner's own
  Start or Stop clears, as do ten minutes, and which is cleared once honoured. Before stopping anything it takes the
  routine's lock as the agent (`claimHomeFile`, the daemon's pid, the CLI's staleness rules) and
  needs no chat turn running; while it moves, the session cannot start (`sessionBlocked` says so,
  409 on Start) and a chat turn answers 503 `Metro is moving this agent's memory…`. The move is
  wanted once the agent is enrolled and api.metro.box answered a sync; after a failure, only once
  it answered again and 30 minutes passed, doubling to 6 hours, whether the session runs or not,
  and never again after 5 failures (until Metro restarts) or a folder over the limits.
- **What the move does**: it copies the old folder (`autoMemoryDirectory` or the home project's
  `memory/`, regular files only, 20,000 entries and 64 MiB at most) into Metro's
  `~/.metro/memory-before-move/` (700, files 600) once, and imports from that snapshot
  (MEMORY.md first, then by path; text for a note path under 1 MiB that is UTF-8, `{path, size}`
  otherwise, 40 MiB of text at most). Then it loads the copy, and pushes, as writes, every note of
  the old folder that changed since the snapshot (a note unchanged since the snapshot keeps what
  api.metro.box has, so an edit made on the page meanwhile is kept), and deletes, as the agent, a
  note of the snapshot the agent deleted since, so it does not come back; a note api.metro.box
  refuses is listed. Only the newest backup is kept: an earlier one is renamed aside and removed
  once the new snapshot is complete. Only when the copy matches the set hash is `memory-move.json`
  (Metro's folder) set `moved: true`. Then the snapshot is refreshed, **everything left in the old
  folder that is not a moved note** (refused notes, files too deep, links, anything else) is moved
  as the agent to `~/memory-not-moved/<its path>` and counted, and only then is the old folder
  removed as the agent; a custom `autoMemoryDirectory` is left where it is, untouched, and the
  agent's home project is the one named as moved (`removable` in `memory-move.json` says which
  folder metro may remove).
- **The old folder is only ever read as the agent** (`agent-user/agent-tree.ts`), wherever it is: the
  agent chooses `autoMemoryDirectory`, so it can be outside its home. A small script runs through
  `sudo -u agent` with a runtime picked by absolute path (`agent-user/agent-runtime.ts`: the first of
  the daemon's own `process.execPath`, `/usr/local/bin/bun`, `/usr/local/bin/node`, `/usr/bin/node`
  that metro checks, with `lstat` and no agent process, is a regular file after links are resolved,
  owned by root, not writable by group or others, runnable by others, with every folder above the
  link and above its target owned by root and not writable by group or others; never a `node` or
  `bun` found on the agent's `PATH`, whose `~/.local/bin` comes first; with none, the move does not
  run, one line names what was looked for, and nothing is tried again until Metro restarts) to list the folder
  without following any link and to read files with `O_NOFOLLOW | O_NONBLOCK`, only regular files
  (checked with `fstat` on the open file) and only when their real folder is inside the old folder,
  so a file swapped for a link to Metro's own files, or for a FIFO, after the listing is never read
  and never blocks. Every agent process of the move (the reader, the routine lock, the moves and
  removals as the agent, `agent-user/agent-async.ts`) is started with an async `spawn`, `/bin/sh` by
  its absolute path with `PATH=/usr/bin:/bin`, a timeout that kills it and byte caps enforced while
  the output streams, so the daemon never waits on the agent; and a move or a cleanup never starts
  while another is in flight. A box whose agent user is missing reads nothing. **Everything the script answers is
  treated as hostile**: every path must be relative, with no empty, `.` or `..` part, no control
  character or backslash, 4,096 characters at most, and every place metro writes (the backup,
  `memory-not-moved`) must stay inside its root once resolved (`within` in `old-folder.ts`); one bad
  path refuses the whole listing before anything is written, and the move stops until Metro
  restarts. Answers are capped (32 MiB for a listing, 64 MiB of file bytes for a whole read, a
  header line of 24 bytes), never held beyond the cap.
- **Names metro cannot use** (not UTF-8, a control character, a backslash) are counted, not listed:
  such files stay in the old folder, which is kept for them (the moved notes are removed from it and
  everything else is put away), the cleanup is marked done, and a warning says so once. A failure anywhere before the flip
  leaves the agent exactly as it was, with auto memory and its folder; the snapshot stays, so a
  later attempt imports the same notes (an import that landed but did not load is answered again
  by api.metro.box) and pushes what changed since.
- **After a move to another organization** the box keeps its copy and `moved` (no second import);
  when api.metro.box answers `moved: false` for a box that moved (its agent row was replaced), the
  daemon imports its copy again, at most every 10 minutes.
- **The box's memory routes** (`/api/claude/memory…`) read the copy for the moved project and answer
  409 `This agent's memory lives on metro.box now…` to a write or a delete; other Claude projects are
  unchanged. So an export still carries that memory, once, from the copy. `GET /api/claude/projects`
  marks that project `memoryMoved: true`.
- **Restore** (`packages/client/src/export/agent-memory.ts`): a `.metro` file's memory goes to a moved
  agent through api.metro.box (the page's admin routes), only the notes of the project whose memory
  moved (the box's `memoryMoved` project): append skips a path that has a live note, overwrite saves
  it at its current revision, a missing one is created, and every note api.metro.box refuses, and
  every note of another Claude project, is counted and named on the import page.
- **The agent's own memory job** (state `own`: a cron line metro could not name, or an agent timer)
  is left alone until the memory moved (Less, 2026-12-02). Once moved, `ensureMemoryJob` (run again
  right after the move) installs Metro's block as on any box and keeps as a
  `# replaced by memory-routine: ` comment (so it can be put back by hand; the Routines switch Off
  puts it back too) only a cron line that clearly writes the old memory: its command names the old
  memory folder, or its command's name has `memory` in it (as before the move). Any other line, even
  with the word memory in it, stays as it is. A second run changes nothing. An own timer (Lisa's
  `memory-daily`) cannot be switched off by metro (the helper has no command for it): Metro's block
  is installed beside it, the timer keeps running and its writes reach only the old path, and the
  daemon logs a warning at each check.
- **Not done**: the page does not yet list the box's later refusals (`refusedAfter` in
  `memory-move.json`), only the import's.

## What step 3 removed (2026-12-03)

Every box ran beta.350 and api.metro.box answered `moved: true` for every agent, so what only served
the memory on the box went:

- **The box's memory routes**: `GET /api/claude/memory`, `GET`, `PUT`, `DELETE /api/claude/memory/<note>`
  (404 for a read, 405 for a write now) and the `hasMemory` flag of `GET /api/claude/projects`.
  `memoryMoved` stays on the agent's home project, for the restore of an older `.metro` file (until
  2026-12-14, when `GET /api/claude/projects` went too: step 6, part C of `docs/SESSIONS-IN-DB.md`).
- **The move of the old auto-memory folder**: `agent-memory/old-folder.ts`, `routine-lock.ts`, most of
  `move.ts`, the session switch (`claude/session-switch.ts`, `switchStep`, the owed start) and the session
  hold (`claude/session-hold.ts`, `MEMORY_MOVING`, the chat 503 `CHAT_HELD`), and the agent-side reader
  only the move used (`agent-user/agent-tree.ts` and the move's helpers in `agent-async.ts`;
  `agent-runtime.ts` stays, #508 picks tmux with it). Nothing reads the old folder's notes any more; the box only checks whether it holds
  any file (below).
- **The not-moved modes**: the runner and every chat run Claude Code with
  `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` always (`AUTO_MEMORY_OFF`). The daemon passes `METRO_MEMORY_COPY`
  only once Metro set the memory up (the copy folder itself is made at start, 755); without it the
  prompt's `# Memory` section is one line saying there is no memory yet and the tools come once Metro
  set it up (`NO_MEMORY`), never the rules for tools that are not listed. `metro memory` lost its Write and Edit mode,
  the ten folders it made and `settleWorkstreams`: it skips while the memory is not set up, as when Metro
  does not answer. The `memory` skill describes one mode; its previous hash is in `PRIOR_MEMORY`.
- **On the page**: the box Memory pages (`BoxMemory`, the box note page and its Delete), the client's box
  memory calls (`fetchMemory`, `fetchMemoryFile`, `saveMemoryFile`, `deleteMemoryFile`) and the old-folder
  parts of export and restore.

What a box does instead (**how a new box gets its memory**): every minute, once the agent is enrolled,
`memory/sync` runs as before. When api.metro.box answers `moved: false` (it keeps no memory for this
agent: a new box, or an agent row that was replaced), the daemon imports its copy, which is empty on a new
box, at most every 10 minutes (`settle` in `agent-memory/move.ts`, which absorbed the step 2 repair). The
import sends the notes found in the copy folder on disk, not the manifest, so a lost or damaged
`memory-copy.json` never turns into an empty import.

**A box that never ran beta.350's move holds** (review of #507): an update straight from an older version,
an older disk image or an old AMI can still keep the agent's notes in the old folder with an empty copy.
So a box that never recorded `moved` first checks, as the agent and at the same 10-minute pace, whether
the old folder (`~/.claude/projects/<home project>/memory`, and `autoMemoryDirectory` when the agent's
settings name one) holds any file: `treeStateAsAgent` in `agent-user/agent-async.ts`, `/bin/sh` with a
fixed `PATH`, `find -P … ! -type d -print -quit` (no link followed, a link in place of the folder counts as
holding, folders with no file in them do not, a time limit and an output cap; a failed check holds too).
While it holds, nothing is imported and the memory stays not set up: one warning names the folder, the
memory tools answer `OLD_MEMORY_LEFT` (the server still keeps notes in its old folder, contact Metro
support: it needs beta.350, which moves that folder), `GET /api/claude/setup` answers `memoryHeld: true`,
and the page's Memory tab says the same. The move itself does not come back. A box that recorded `moved`
never checks: what a step 2 move left behind there is intended. When
api.metro.box answers `moved: true` (after that import, or a box set up again for an agent whose memory
Metro already keeps), the box records `moved` in `memory-move.json` (`{version: 1, moved, movedAt,
folder}`; a record step 2 wrote is read as it is), lists the memory tools and tells a running session
the tool list changed (`announceToolList`), sets `autoMemoryEnabled: false` in the agent's settings and
installs the routine's cron block, as the move did. No session stops and nothing waits on the agent. An
agent moved to another organization keeps its copy and `moved`, as before.

- **Export** reads the agent's live notes from api.metro.box (`gatherAgentMemory`, one read per note) and
  packs them under the project `metro` (`AGENT_NOTES`), never the box, so it works while the box is down.
- **Restore** writes through api.metro.box as before. Notes under `metro` are the agent's; for a file
  exported before (notes under Claude project ids) the agent's own are those of its home project,
  `-home-agent` on every box (`AGENT_HOME`; until 2026-12-14 the page asked the box with
  `fetchMemoryProject` on `GET /api/claude/projects`, which named that same folder, step 6, part C of
  `docs/SESSIONS-IN-DB.md`), and another project's notes are named as not imported. When
  api.metro.box does not answer, every note is named as not imported with the reason and the rest of
  the import stands.
- **A full sync wipes the copy only when api.metro.box says so**: one unreadable entry of
  `memory-copy.json` drops only that entry (and reads the copy again in full). A full answer with no
  notes is authoritative when it says `moved: true` with the empty set's hash (every note was deleted,
  maybe while the box was away): the copy is cleared, so no tool sends the revision of a deleted note. It
  is not trusted when its set says notes exist (the copy is kept, with one warning), and a `moved: false`
  answer never touches the copy (the agent's row was replaced: the box imports the copy instead). An agent whose memory Metro has not set up (a daemon older than beta.350 never imports) gets every
  note refused with one plain sentence; the page's Memory tab says the same instead of reading the box.
- **Kept on every box, and nothing deletes them** (Less, 2026-12-03): `~/.metro/memory-before-move/`
  (Metro's copy of the old folder, 700), the agent's `~/memory-not-moved/`, and an old folder a step 2
  cleanup had not finished.

## The box keeps no copy since 2026-12-06 (step 4 of `docs/MEMORY-OVER-MCP.md`)

The read-only copy, its sync and manifest, `METRO_MEMORY_COPY` and the four tools `memory_write`,
`memory_edit`, `memory_delete` and `memory_move` are gone from the box: every agent reads and writes
its memory with the `memory` tool of mcp.metro.box, which the daemon forwards, and the runner takes
its `# Memory` section from mcp.metro.box (`GET /mcp/memory/prompt`). The daemon removes
`/var/lib/metro/memory/notes` once no session started with it runs. What stays from steps 2 and 3:
the import that sets a new box's memory up (now always empty, and the only signed memory request a
box sends: once enrolled until it works, then once per start), `memory-move.json` and `moved`, the
hold for an old folder (`OLD_MEMORY_LEFT`, `memoryHeld`), `~/memory-not-moved/`,
`~/.metro/memory-before-move/`, `autoMemoryEnabled: false` and the routine's cron block. Details:
What step 4 built in `docs/MEMORY-OVER-MCP.md`.

## Not covered here

- Memory for agents without a server (tools on mcp.metro.box), shared organization memory,
  search on the server: see `docs/MEMORY-OVER-MCP.md`.
