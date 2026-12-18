# Sessions in Metro's database (plan, 2026-12-11, revised 2026-12-12)

Every Claude Code session lives in Metro's database and nowhere else: the agent's main session,
every metro.box chat, and the workers of both. **No session stays on a box.** Claude Code can only
run a session from a file on disk, so a box holds a session's file only while a process uses it:
fetched from Metro before it starts, saved to Metro as Claude Code writes it, and removed once the
process has ended and Metro holds every byte. The page reads sessions only from Metro, so they show
while a box is down, and a new or replaced box needs nothing from the old one.

This is the first part of the larger move in `docs/HOSTED-SESSIONS.md` (Less, 2026-12-12: "start
with completing the session migration"): the same routes later serve the host manager on each
organization's server, and the tables move with the organization's data.

## What Less asked (2026-12-08 to 2026-12-12)

- "We need to move the sessions storage into Metro db."
- On a box being gone or replaced: "Everything should live on metro db."
- "Sessions should not stay in the box (agent servers). The db will be the single source of truth."

## Decisions (Less)

1. **Every session moves** (2026-12-11): the main session, every metro.box chat, their workers.
2. **Postgres, sealed chunks** (2026-12-11): next to chats and memory, sealed with
   `METRO_CONNECTORS_KEY`, split into chunks. No S3.
3. **Readers** (2026-12-11): a chat's sessions to whoever may read that chat, and to admins; every
   other session (the main session included) to admins only.
4. **Metro's database is the one source, and nothing stays on the box** (2026-12-12). A box keeps a
   session's file only while it runs.

## What this starts from (read in the code, 2026-12-08 to 2026-12-12)

- **Where the files are**: the agent's `~/.claude/projects/-home-agent/` (`/home/agent` on a box):
  `<session id>.jsonl` for the main session and each chat; a worker in
  `<session id>/subagents/agent-<id>.jsonl` with its `agent-<id>.meta.json`; large tool results in
  `<session id>/tool-results/`, which the transcript names by path. Claude Code writes them as the
  agent, mode 0600.
- **Who points at which session**: the runner keeps the main session id in
  `~/.metro/agent-session.json` (`SessionStore` in `packages/sdk-runner/src/session-store.ts`, with
  the unanswered inputs, interrupted inputs, worker tasks and context size). Each chat runs in its
  own `metro chat` process (`apps/daemon/src/chat/process.ts`); the daemon keeps each chat's session
  id in `<agents dir>/chat-sessions.json` (`ChatSessions` in `apps/daemon/src/chat/sessions.ts`) and
  sends it with every turn (`turns.ts`). Both resume only when the file is on disk (`resumable()`,
  `kept()` in `packages/sdk-runner/src/chat-turn.ts`), else they start fresh.
- **Who reads them**: the daemon's `/api/claude/projects`, `/sessions`, the transcript pages, the
  tool call and worker views (`claude/files.ts`, `tool-call.ts`, `worker-files.ts`), read as the
  agent; the page's Sessions and Transcript views and chat tool calls; `PUT` and `DELETE
  /api/claude/sessions/<id>`; the `.metro` export and import (`sessions` section); the memory
  routine (`changedTranscripts` in `packages/cli/src/memory.ts`), which reads the week's changed
  transcripts on disk.
- **A transcript is not append-only** (Claude Code 2.1.287): removing a tombstone truncates the last
  64 KiB in place, or rewrites the whole file up to 50 MiB; a worktree move renames. Resume reads
  the whole main file, keeping what follows the last compact boundary when it is above 5 MiB.
- **Sizes**: Tony's box about 0.4 GB (largest file 253.8 MB), Less's Mac 1.2 GB in 221 files.
  JSONL compresses about 5 to 10 times.
- **The SDK's `sessionStore` is not usable**: it loads the whole session into a temporary config
  folder without skills, agent definitions or `CLAUDE.md` (SDK 0.3.287, 2026-12-08).
- **Metro being down already stops the agent**: every model request goes through gateway.metro.box
  and every chat turn needs a ticket from api.metro.box. Fetching a session from Metro before a run
  adds no new way to fail.

## How it works

### Tables (one migration, shipped alone: `0056_agent_sessions`)

- `agent_sessions`, one row per file: `id` (11 characters), `owner` (cascades with the
  organization), `agent` (cascades with the agent), `session` (Claude Code's id), `kind` (`main`,
  `chat`, `other` for a transcript; `worker` and `file` for what sits in a session's folder, which
  always have a `parent`), `chat` (a chat id or null, no foreign key), `parent` (the session's row,
  cascading), `path` (under the project folder, for example `<id>/subagents/agent-<id>.jsonl` or
  `<id>/tool-results/<name>`), `size` (bytes saved), `compact_at` (the offset of the last compact
  boundary seen, or null), `title` (sealed, the first prompt, for the list), `created_at`,
  `updated_at`, `deleted_at` (a tombstone: a deleted file is never uploaded again). Unique on
  `(agent, path)`.
- `session_chunks`: `session` (cascades), `seq`, `start`, `bytes`, `sha256` (of the plain bytes,
  computed by api.metro.box when it receives them), `body` (gzip then sealed, `metro-session/v1`,
  the additional data naming the agent, the row and `seq`, so a chunk copied elsewhere does not
  open and a move to another organization needs no new seal), `at`. Primary key `(session, seq)`. Chunks have a fixed size (256 KiB in the code, at most
  1 MiB in the table): the last one is replaced as the file grows, and a chunk whose bytes changed
  is replaced in place.
- `agent_ledgers`: one row per agent, the runner's ledger (sealed), so `agent-session.json` is no
  longer the source.
- `chats.session`: the Claude Code session a chat resumes, so `chat-sessions.json` is no longer the
  source.
- Every table cascades from `agents` and `organizations`, so deleting an agent or an organization
  deletes its sessions (the delete dialog says so).
- **Deleting a chat deletes its sessions**: their chunks go and the rows keep a tombstone, in the
  chat's own delete transaction, so a box that still has the file removes it instead of saving it
  again.
- **Moving an agent to another organization** (decided while building step 2, 2026-12-12, to match
  what a move already does): its chat sessions go with its chats, which a move deletes; its other
  sessions and its ledger go with it, like its memory and its history, by changing `owner` only.
- **Limits**: 32 GiB a file and 64 GiB an agent (1 GiB and 16 GiB until 2026-12-13, when Emma's main session, running since 2026-10-05, was found at 25.3 GB), 50,000 files an agent; a file past a limit is refused with
  its reason, the others in the same request are kept.

### Saving as Claude Code writes

- **The daemon watches the project folder** (`sessions/mirror.ts`): it lists the folder as the agent
  (one `find -printf`: names, sizes, times) every 2 seconds while a session runs and every 30
  seconds otherwise, and for each file that grew it reads the new bytes as the agent (`readRange`)
  and sends them. A file that shrank, or whose saved last chunk no longer hashes the same, is
  compared chunk by chunk with Metro's hashes, and only the chunks that differ are sent again.
- **One signed request carries many chunks**: `POST /api/agents/sessions/chunks` (`MetroAgent`), up
  to 4 MiB of body. A chunk already saved with the same bytes (same row, `seq` and hash) is a no-op, so a retry or
  a replay changes nothing. The pace stays inside the agent's 3,000 signed requests per 5 minutes,
  which the approval relay and the inbox share; step 2 checks whether this route needs its own
  budget.
- **The runner and chats tell Metro which session they use**: the runner hands its ledger to the
  daemon when it changes (`agent_ledgers`), and a chat's session is written to `chats.session`
  instead of `chat-sessions.json`. The daemon relays both, signed.
- **Nothing logs a transcript's text**, a chunk's content or a title; only ids, sizes and counts.

### A session's file lives only while it runs

- **Before a run**: before the session watcher starts `metro agent`, the daemon reads the runner's
  ledger from Metro and writes the main session's file as the agent (`home-fs`), with its workers'
  files and tool results. Before a `metro chat` process starts, it does the same for that chat's
  session. Only from the last compact boundary when Metro knows one (`compact_at`), else the whole
  file; step 4 checks on a real resume that a file starting at a compact boundary resumes the same.
  A session Metro does not have starts fresh, as today when the file is gone. Metro unreachable
  means wait and try again, never start fresh: the agent cannot run without Metro anyway.
- **After a run**: when `metro agent` or a `metro chat` process has exited, the daemon saves what is
  left, checks Metro's `size` and every chunk's `sha256` against the file on disk, and only then
  removes the file as the agent. A mismatch keeps the file and sends it again; the file is never removed before
  Metro holds the same bytes.
- **What was on the box before**: the first run of the release uploads every file already in the
  project folder (Tony's 0.4 GB), newest first, then removes each one whose size and chunk hashes Metro
  confirms, unless it is running. The log says how many files and bytes, never a name or a line.
- **A file Metro does not know** (made while the box could not reach Metro) is uploaded before
  anything else, never dropped; a session Metro has tombstoned is removed from disk.
- **Claude Code's other folders** (`file-history`, `todos`, `shell-snapshots`, `debug`) are not
  sessions: step 4 lists what is in them on a real box and decides whether each is turned off or
  cleaned with its session.

### The page reads only Metro

- api.metro.box answers the session list, the transcript pages (newest first, read from the last
  chunks, never the whole file), the tool call and the worker views; the parsing that lives in the
  daemon today moves to a shared package both use.
- **Readers** (decision 3): a chat's sessions and their workers to whoever may read that chat
  (`chat_members`, or everyone in the organization for an open chat) and to admins; every other
  session to admins only. Today any member reads every transcript that is not a chat's, so this is
  stricter.
- **Delete** (admins, typed confirm): removes the rows and chunks and leaves a tombstone.
- **The `.metro` export and import** read and write sessions through api.metro.box.

### The memory routine

`metro memory` reads the sessions from Metro, never from the box's folder (Less, 2026-12-13: "Can
the routine read session from the db?", then "We should never have session in servers"). It has no
file tool at all (`--tools ""`), only `memory` and `sessions`, both through the daemon's
`/mcp/memory`, which marks every call `box.metro/writer: routine`. mcp.metro.box serves `sessions`
only to a box's own token and only for such a call (`apps/mcp/src/sessions.ts`), and lists it
nowhere, so no daemon forwards it to the agent's own session (a person in one chat could otherwise
ask the agent to read another person's chat):

- `list {since}`: the top sessions (main, chat, other) whose last activity
  (`coalesce(last_at, updated_at)`) is at or after `since`, most recent first, 200 at most, with
  kind, title, times and size. The CLI asks it before anything else and skips without tokens when
  nothing was active or Metro cannot answer; the prompt names each session by id, kind, last
  activity and size, never by title.
- `read {session, before?}`: the transcript newest first by byte offset, as on the page
  (`entriesBefore` in `@metro-labs/connectors/session-reading`), 50 entries or 50,000 characters a
  page, each entry cut at 4,000 characters, tool inputs at 300 and results at 600; the answer ends
  with the `before` of the older messages. A part whose chunks are not all in Metro yet answers an
  error, never misplaced bytes.

The reading code (the session tables, the reads, the sealing of chunks and titles, the transcript
reader) lives in `@metro-labs/connectors` so api.metro.box and mcp.metro.box share one copy; writes
stay in `apps/api`. Worker transcripts are not read: their results are in the parent's.

## Steps

1. **Migration alone** (api deploy): `0056_agent_sessions`, the three tables and `chats.session`.
   No code names them yet; step 2 adds them to the schema and the organization deletion list.
2. **api.metro.box routes**: the signed chunk upload, the signed fetch (whole file or from an
   offset), the signed state read and write, the page's list, transcript, tool call, worker and
   delete routes with the readers rule. Tests on PGlite with the real migrations: sealing and its
   additional data, idempotent chunks, replaced chunks and their hashes, tombstones, readers per
   chat, cascades, the organization deletion list, the move.
3. **Box release, part 1: save everything, remove nothing.** The watcher, the first upload, the
   ledger and the chat map sent to Metro. Files stay on the box. Checked on Tony first: every file's
   size and chunk hashes in Metro against the folder. Saving is switched on per agent on
   api.metro.box (`METRO_SESSIONS_AGENTS`, unset means none, `*` every agent), so the release can
   reach every box while only Tony saves, and one change stops every box if Postgres grows too fast.
   (The switch went on 2026-12-18: api.metro.box saves every agent's sessions, with no 409
   `sessions_off`.)
   The box's watcher (`apps/daemon/src/sessions/`) lists the agent's project folder as the agent
   every 5 seconds (2 while it sends), compares what changed with the hashes Metro holds and with
   its own last read, and sends at most 4 MiB a request (a file Metro refused, for its size for example, is planned again from what Metro holds once it changes, never only from where it was when refused: Emma's 25 GB main session, refused before #577, had sent only its new pieces since; and on a fresh start, every piece Metro lacks below the size it holds is sent too, since those new pieces carried the whole size and a start trusted it); the runner's ledger is read the same way
   and sent when its text changes; a chat's new session goes to `chats.session` when the chat
   starts it.
4. **The page reads Metro**: Sessions, Transcript, chat tool calls, worker views, export and import,
   from api.metro.box, so nothing on the page needs a box's files any more. Built as three PRs: the
   time columns alone (`0058`); the api reads (`docs/rules/HTTP-API.md`: transcripts newest first by
   byte offset, times read from the lines api.metro.box receives and filled for older files by a
   slow loop); then the page, which reads Metro for an agent `saving` is on for, and the box
   otherwise, until every agent saves.
5. **Box release, part 2: nothing stays.** Fetch before a run, remove after it, remove the files
   saved in step 3 once their hashes match, the ledger and the chat map read from Metro, the memory
   routine reading Metro, the compact boundary resume and Claude Code's other folders checked.
   Checked on Tony first, then every box. Built in parts: first the fetch before a run
   (`POST /mcp/sessions/stage` from the runner and from each chat, `docs/rules/SDK-RUNNER.md`),
   which only fills in files the box lacks and restores a lost `agent-session.json`, and removes
   nothing; then the removal after a run and of the files already saved; then the memory routine.
   **The current main session stays on the box while it is the runner's** (Less, 2026-12-13: Emma's
   is 25.3 GB, and fetching it at every restart would take minutes; revisit once resuming from the
   last compact boundary is tested). The removal (`apps/daemon/src/sessions/prune.ts`) runs every 5
   minutes once nothing waits to be saved, and removes a file only when its session is not in use
   (not the runner's main session, no live chat process), it has not changed for 10 minutes, Metro
   holds it with the same size and every chunk's SHA-256 matches the whole file read just before,
   or Metro marked it deleted, and its size and time did not move in between; 256 MiB are read a
   pass at most, with a pause between reads; a folder goes only once empty (`rmdir`); nothing is
   removed while the runner's state cannot be read.
6. **Cleanup** once every box runs step 5: the box's session routes, `chat-sessions.json`,
   `agent-session.json` as a source and the page's box readers go; `CLAUDE.md` and `docs/CHATS.md`
   say where sessions live. Built in parts, the page first, since it ships before the boxes update.
   **6, part A built** (2026-12-14, page only): every agent saves (`METRO_SESSIONS_AGENTS='*'`), so
   metro.box reads sessions only from Metro (Conversations, a transcript, Recent conversations, a
   tool call, Delete session, Say hello and the export); `saving: false` shows one sentence, never
   the box (`docs/rules/APP.md`; that sentence went on 2026-12-18 with the switch, and the page no
   longer reads `saving`). Three page calls still reach a box: an import writes a session
   file through it (`PUT /api/claude/sessions/<id>`), since Metro has no route to write one;
   `GET /api/claude/projects` names the folder for that write and the memory folder for notes from
   an older `.metro` file; and a chat's worker steps (`/api/chat/workers/<worker>` with the chat
   ticket), since the page does not know a chat's session id. Part B (the box's routes, below) keeps those
   three and removes the rest.

**6, part B built (2026-12-14, a box release):**

- **The box serves no session**: `GET /api/claude/sessions` (the list), the transcript pages, the raw
  download (`?raw=1`), `DELETE /api/claude/sessions/<id>` and the tool call view (`?tool=`) answer 404
  like any unknown route, and their readers (`listClaudeSessions`, `readTranscript`,
  `deleteClaudeSession`, `claude/tool-call.ts`, `sessionFilePath`) are gone, with the `hidden` list.
  Three box routes stay because the page still calls them after part A: `GET /api/claude/projects`
  (the import's target folder and the old memory notes), `PUT /api/claude/sessions/<id>?project=` with
  a text/plain body (the `.metro` import; Metro has no write route yet), now admin only since nothing
  hides a chat's transcript from it any more, and `POST /api/chat/workers/<id>` (a chat worker's steps;
  the page has no chat session id to read them from Metro).
- **A chat's session comes from Metro** (`chats.session`): the daemon reads it before a chat's first
  turn since boot and keeps only an in-memory map of what it read or saved (`ChatSessions`, for the
  watcher's kinds and the cleanup's sessions in use). A read that fails refuses the message (503),
  never a fresh session in place of the old one; a new session is saved at once, and again before the
  chat's next message if that failed.
- **`chat-sessions.json` is moved once** (`chat/sessions-move.ts`): each entry is read from Metro and
  saved when Metro has none (a chat Metro no longer has is dropped), one chat every 2 s, then the file
  is removed (a regular file only); a failure keeps it for the next start.
- **The watcher never turns a chat's transcript into `other`**: a session the daemon knows neither
  as the ledger's main nor as a chat's keeps the chat Metro holds when Metro holds it as a chat's, so
  a restart or an empty map changes nothing; any other such session is `other`, as before (a former
  main session included).
- `agent-session.json` stays the runner's working copy: the daemon sends it to Metro and `stage`
  restores it when missing; no route serves it to the page.

**6, part C1 built (2026-12-14, api.metro.box and the page; boxes on beta.374 keep their routes):**

- **An import writes into Metro** (`POST /api/agents/<id>/sessions/<session>/import`, admins,
  `docs/rules/HTTP-API.md`): the page encodes the session's text once and sends it in pieces of 16
  whole 256 KiB chunks (4 MiB, under Cloudflare's 100 MB body limit; a session in an export is 512 MiB
  at most), and the last piece carries `size`. Pieces may come in any order and more than once; the
  last one sets the size only when every chunk is there, so a session is never shown cut. The chunk
  writes, the sealing and the limits are the box's save (`sessions/chunks.ts`). The title (first
  prompt) and the last compact boundary are worked out by api.metro.box from the chunks with the
  box's own code, moved to core for both (`promptTitle`, `compactBoundaryIn`). An imported session is
  kind `other`; one Metro deleted, or holds as the agent's main session or a chat's, is answered
  `skipped` and counted as left alone. Append skips the ids Metro lists with bytes (a session half
  imported before is sent again); overwrite replaces an `other` session. Every session of the file goes
  to the agent, whatever Claude project it named. The page asks for sessions only from an admin, like
  skills.
- **A chat's worker steps come from Metro** (`GET /api/chats/<chat>/workers/<worker>`, whoever may
  read the chat): api.metro.box resolves `chats.session`, and the parsing is the one both already
  shared (`workerParts` in `@metro-labs/core/chat-worker`, the last 2 MiB). The page no longer needs a
  live box or a box version for them; a worker Metro does not hold yet (the box saves every 2 s while
  it works) shows no steps rather than an error.
- **The memory of an older `.metro` file**: `fetchMemoryProject` asked the box which Claude project was
  the agent's home (`~/.claude/projects/<home>`), so an older file's notes of that project landed as
  the agent's memory and other projects' were refused. Every box's agent home is `/home/agent`, which
  the box named `-home-agent`, so the page now uses that name (`AGENT_HOME`) and asks nothing.
- So no page call reaches `GET /api/claude/projects`, `PUT /api/claude/sessions/<id>` or
  `POST /api/chat/workers/<worker>` any more; part C2 removes them from the box.

**6, part C2 built (2026-12-14, a box release, after C1's page and api are live):**

- **The box serves no session route at all**: `GET /api/claude/projects`, `PUT
  /api/claude/sessions/<id>` and `POST /api/chat/workers/<worker>` answer 404 like any unknown route.
  Their readers and writers are gone (`claude/session-files.ts`, `claude/worker-files.ts`,
  `memoryProject`, `safeName`, the `memoryMoved` mark, the memory's `project()` and `homeProject()`),
  and the chat API no longer takes the chat sessions or a worker reader. `listClaudeProjects` stays:
  Settings lists each project's own settings files with it.
- `/api/claude/…` keeps `session`, `session/snapshot`, `setup` and `settings`. The compat probe calls
  none of the removed routes (C1 dropped them).

### The main session keeps only its last part on the server (step 7, plan, 2026-12-13)

Less, 2026-12-13: "We should never have session in servers, it should go straight to Metro db, metro
db is single source of truth." Claude Code writes the running session to a file and resumes only from
a file (the Agent SDK 0.3.287's `sessionStore` still writes locally, is alpha, and drops a batch after
3 failed tries), so the most a server can hold is a working copy of what the session needs. Today the
runner's main session stays whole while it runs (step 5's option A): Emma's is 25 GB, since
2026-10-05.

What Claude Code needs is small: resuming a file over 5 MiB, it keeps only what follows the last
compact boundary (measured on 2.1.287, above). So:

1. **Fetch from the boundary.** When the runner starts and Metro holds its main session above
   5 MiB, the box writes only Metro's bytes from the 256 KiB chunk that holds the last compact
   boundary (`compact_at`), not the whole file, and keeps that chunk number in Metro's own folder
   (`<agents dir>/session-offsets.json`, never in the agent's home).
2. **Save with the offset.** The watcher maps the local chunk `j` to Metro's chunk `j + offset`, so
   Metro's copy stays whole and api.metro.box changes nothing. The cleanup (step 5) treats such a
   file like any other.
3. **Trim while it runs.** After each compaction, between turns, the runner ends its session and
   resumes it at once, which fetches again from the new boundary. The server then holds at most
   one compaction's worth (a few MB; the runner compacts at 80k to 120k tokens). A compaction
   already writes the prompt cache again, so the restart costs about nothing more.
4. **The whole file leaves.** The old whole file is removed once Metro holds it byte for byte, as
   for every other file.

**Experiment first (7a, a few cents of model use):** cutting at a chunk start leaves part of a line
before the boundary. On a copy of Tony's main session in a scratch folder, resume once from the whole
file and once from the cut file with `claude -p --resume` on the cheapest model, and compare what the
model gets (the answer's input tokens and the first message after the boundary). If the cut line
breaks the resume, cut at the boundary line instead and keep the head of that chunk in Metro's folder
so the saved chunks still line up.

**7a done (2026-12-13, on Tony, Claude Code 2.1.287, no model called):** a scratch copy of his main
session (5,590,793 bytes, 5 compactions, the last at byte 5,311,314) was resumed with `claude -p
--resume` against a local stand-in for the model API that only recorded the request, once from the
whole file and once from the file cut at the start of chunk 20 (byte 5,242,880, 347,913 bytes, its
first line broken). Both requests were identical: 140 messages, 100,333 characters, the same system
prompt and tools. Claude Code skips the broken line, and the conversation it rebuilds starts at the
last compact boundary either way, so the cut at a chunk start works and no head bytes need keeping.

**Steps:** 7a the experiment (done); 7b one box release (fetch from the boundary, the offset map, the trim
when the runner starts, tests; built 2026-12-14, below); 7c the restart after each compaction (point 3
above, built 2026-12-14, below). Tony first, then every box. On Emma, her 25 GB file leaves the server once
Metro holds it whole (#581) and the runner restarts on 7b.

**7b built (2026-12-14, not yet run on a box):**

- **The record** (`sessions/offsets.ts`, `SessionOffsets`): `<agents dir>/session-offsets.json`,
  `{version: 1, files: {<path>: {chunk, head, bytes, previous?}}}`, written whole and atomically,
  0600, in Metro's own folder (the agent view copies only its allow-list, so never this file). Only a
  transcript (`<session>.jsonl`) can have one. A record that cannot be read holds every transcript
  (not saved, trimmed or removed) with one warning, and is never rewritten.
- **The watcher and the cleanup** (`mirror.ts`, `prune.ts`): a file with offset `k` sends local
  chunk `j` as Metro's chunk `j + k`, its size as `k * 256 KiB` plus the local size and a compact
  boundary found locally shifted the same way; Metro's size, chunk hashes and boundary are shifted
  back when the watcher learns the file, and it learns it again whenever the record changes. A
  trimmed file never sends a title (its first line is cut), and a boundary mark in its cut first
  line is not reported. The cleanup proves local chunk `j` against Metro's `j + k`, needs Metro to
  hold every chunk from 0, and drops the record with the file. A file with no record works as
  before.
- **Which offset a file has**, decided when the watcher or the cleanup first sees it (a crash
  between the record and the rename): trimmed when its first `bytes` hash to `head` or it is shorter
  than the cut; the file it was cut from when its bytes at the cut hash to `head` (the record then
  goes back to `previous`, or is dropped); anything else is held, never sent or removed, with one
  warning (a chunk number and a size, never a path).
- **Fetch from the boundary** (`stage.ts`): for `{"main": true}`, a main session file the box does
  not have, which Metro holds above 5 MiB with a `compact_at`, is written from chunk
  `floor(compact_at / 256 KiB)`, each chunk checked as before. Workers, tool results and chats come
  whole. Below 5 MiB it comes whole, as the plan's point 1 said.
- **The trim when the runner starts** (`trim.ts`): in the same call, when the main file is on the box
  at offset `c` and Metro's boundary gives `k > c`, the local chunks `[0, k - c)` are read as one
  stream as the agent (one `cat`, with a pause between pieces) and each is compared with Metro's
  `[c, k)`; only if all match, the rest is copied to a temporary file as the agent (`cutHomeFile`,
  `tail -c +N`, its size checked, never through a link), the file is checked unchanged, the record is
  written, and the temporary file is renamed over it as the agent (`replaceHomeFile`). Anything else
  keeps the file and logs one line with counts and a reason. It gives up after 8 minutes
  (`TRIM_WITHIN_MS`), under the runner's 10-minute wait, so Claude Code never starts on a file being
  cut. Nothing logs a path or a line.

Where it differs from the plan above: the record carries `bytes` (the length `head` covers, since a
trimmed file shorter than one chunk grows inside its first chunk, which would change a whole-chunk
hash) and `previous` while a cut is made on top of an earlier one (so a crash before the rename is
told apart from the earlier cut; it is written away right after the rename). A fetched file's record
is written before the file is renamed into place (the fetch makes its temporary file and renames it
in one step), which the same decision covers. The watcher's pass, the cleanup and the main session's
fetch and trim hold the record one at a time (`SessionOffsets.hold`), so the watcher never reads a
file while it is cut. Reading Emma's 25 GB at a disk's 125 MB/s takes about 3.5 minutes once; a
disk too slow to do it within 8 minutes keeps the file and tries again at the next start.

**7c built (2026-12-14, the daemon, not the runner):** the session watcher (`claude/session.ts`, every
15 s) restarts a running session the way it restarts one after an update, when `CutRestart`
(`sessions/cut-restart.ts`) asks for it. It asks only when all of these hold: the runner is alive and
idle (`agentBusy` false: no worker, turn, compaction, approval, queued message or live call) for 2
minutes in a row; the session it holds is the ledger's main session; the watcher's last pass left
nothing of that file to send (`SessionMirror.settled`: nothing waits, Metro's size is the size last
seen, the file is not held, refused or deleted); Metro holds it above 5 MiB with a boundary at least 4
chunks (1 MiB) past the file's offset, and every chunk before the boundary (`cutDue` in `trim.ts`).
It asks once per boundary and once an hour at most, so a cut that fails (a slow disk, a chunk that
differs) never loops; a daemon restart forgets both. The cut itself is 7b's trim when the runner
starts, which checks every byte again. Nothing is cut while the agent works: the restart waits, and
the next compaction moves the boundary. The runner is not changed: Claude Code resumes from the file
like after any restart.

### Many files a request (2026-12-16)

Measured on Emma (beta.376, 2026-12-15): a metro.box chat's files leave the box after 10 quiet
minutes (`QUIET_MS` in `prune.ts`), and the next message fetched them all before the reply started,
one `read` request per file (one per 4 MiB of a larger one): 759 files (1 GB) for one chat, and 713
files pruned at 19:57 and fetched again from 20:09, which spent the agent key's signed requests (600
per 5 minutes, shared with mcp.metro.box) and held the agent for 3 minutes.

- **api.metro.box answers many files at once** (`POST /api/agents/sessions/read-files`,
  `docs/rules/HTTP-API.md`): up to 256 files in the order asked, whole small files and chunks of
  several files, until 5 MiB of chunks; only the last file can stop short, and the box asks again
  from there. A later file with no room left is not listed, and a file with a chunk that does not
  open is named `unreadable` instead of failing the whole request.
- **The box fetches through it** (`sessions/fetch.ts`, `ChunkFetch`): it asks for the file it
  writes next and every file after it, keeps what came for the later files (one answer at most in
  memory) and streams a file larger than an answer over several requests. Every chunk is still
  checked against the SHA-256 from `hashes`. An api without the route (a 404, 400 or 405) is read one
  file a request with `read` for the rest of that fetch.
- **A file is kept only whole, and never over another one** (`receiveNewHomeFile`): the temporary
  file is linked into place only when its size is the size expected, and `ln` refuses a name already
  taken. Before, a fetch that broke off half way (a chunk missing or not matching its hash) ended the
  agent's `cat` all the same, and its `mv -f` put the cut file in place.
- Requests for the 759 files of 1 GB: before, one a file and one more per 4 MiB of a larger file, so
  at least 759 and about 1,000; now about 205 (1 GB at 5 MiB an answer), and only 3 when the files
  are small (256 files a request).

### The transcript first, the rest while it runs (2026-12-16)

The same chat still waited for all its files before its reply, though Claude Code needs only one of
them to resume. Read in Claude Code 2.1.287 (the one the Agent SDK pin bundles): a session resumes
from `<session>.jsonl` alone (what tool results it replaced is rebuilt from that transcript); a
worker's `agent-<id>.jsonl` and `agent-<id>.meta.json` are read only when `SendMessage` resumes that
worker, and a missing transcript is then an error (`No transcript found for agent ID: <id>`), never
a fresh worker, while a missing meta resumes it as a general-purpose agent; a tool-results file is
read only when a tool reads the path the transcript names.

- **Before a run only the transcript is fetched** (`stageSession` in `sessions/stage.ts`), from its
  last compact boundary for the main session as before. A busy Metro (429, 5xx, no answer) is asked
  again after 2 s, doubling to 30 s, within 8 minutes; the runner waits 10. A refusal still fails
  the stage at once.
- **The other files follow while the session runs** (`Backfill` in `sessions/backfill.ts`): one
  queue a session, metadata first, then worker transcripts, then tool results, 256 files or 5 MiB a
  request, one request every 2 s at most for the whole box, so the 759 files of 1 GB take about
  205 requests over about 7 minutes, and never more than 150 in any 5 minutes, well inside the
  agent key's signed requests. A 429 pauses every queue (10 s doubling to 5 minutes) and drops
  nothing. A 5xx or no answer pauses only that session's queue the same way and puts the failed
  batch at its end, so other sessions, and the session's other files, go on; after 8 failures in a
  row only that batch is left for the session's next run. A refusal drops only its batch, and a file
  Metro does not hold whole or cannot open (`unreadable`) is skipped and counted. A file that
  appeared on the box meanwhile is never fetched over. A chat session's queue stops when its chat
  no longer runs, and its next run lists the rest again; the main session's queue runs to the end.
  A daemon restart forgets the queues: the next need of a running session lists it again, and the
  rest waits for its next run.
- **A tool that needs a file before it came waits for it** (`needHook` in the runner's `stage.ts`):
  a `SendMessage` to a worker id whose transcript is not on the box asks for that worker's two
  files; a running worker, a name or no target asks for nothing. A `Read` of a missing file in a
  session folder asks for that file. The daemon puts those files first and answers once none of
  them still waits (at once when none is queued), after 5 minutes at most; then the tool runs. A
  session that does not run is never fetched for a need. So a worker is never resumed before its
  transcript is there, unless Metro could not give it in 5 minutes: then `SendMessage` fails with
  Claude Code's own error and the file still arrives, nothing is lost. A tool result read another
  way (Bash, Grep) before it arrived is not found, and is there a moment later.
- Requests before the reply of that chat: about 205 after the batched read, now 1 for the list
  and 1 a 5 MiB of transcript (the transcript of a chat, kept whole, is a few MiB).

## Open points

- **Postgres size**: about 0.4 to 1.2 GB of files per agent today, 5 to 10 times less once
  gzipped, and nothing is deleted by time. Watch it in PlanetScale after step 3.
- **The runner's ledger holds unanswered inputs** (people's messages not yet consumed): sealed like
  chat messages; check the size cap (200 rows today).
- **Rewrite storms**: a whole-file rewrite sends again every chunk after the first changed byte,
  up to 50 MiB. Rare (tombstone removal); watch the counts in step 3.
- **A crash between two saves** loses at most the last 2 seconds a running session wrote.
- **Later, from `docs/HOSTED-SESSIONS.md`**: the tables move into each organization's own database,
  a session may belong to a chat with no agent, and the host manager on the organization's server
  does the saving instead of a box's daemon.
