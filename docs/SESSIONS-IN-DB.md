# Sessions in Metro's database (plan, 2026-12-11)

Every Claude Code session of an agent lives in api.metro.box's Postgres: the agent's main session,
every metro.box chat, and the workers of both. The box keeps only a working copy, because Claude
Code can run a session only from a file on disk. Metro's database is the one source: every change
Claude Code makes to a session file is saved there as it happens, a box fetches a session from
there before it starts or resumes it, and the page reads sessions only from there, so they show
while the box is down. The plan ships in six steps; steps 3 and 4 need a box release.

## What Less asked (2026-12-08, 2026-12-11)

"We need to move the sessions storage into Metro db." On where a session lives when a box is gone
or replaced: "Everything should live on metro db."

## Decisions (Less, 2026-12-11)

1. **Every session moves**: the main session, every metro.box chat, and their workers.
2. **Postgres, sealed chunks**: in api.metro.box's database next to chats and memory, sealed with
   `METRO_CONNECTORS_KEY`, split into chunks. No S3.
3. **Readers**: a chat's sessions to whoever may read that chat, and to admins; the main session
   (and every other session) to admins only.
4. **Metro's database is the source.** The box's file is a working copy; a session that is not in
   the database does not exist for the box.

## What this starts from (read in the code, 2026-12-08 and 2026-12-11)

- **Where the files are**: all in the agent's `~/.claude/projects/-home-agent/` (`/home/agent` on a
  box): `<session id>.jsonl` for the main session and each chat, a worker in
  `<session id>/subagents/agent-<id>.jsonl` with its `agent-<id>.meta.json`, large tool results in
  `<session id>/tool-results/`. Claude Code writes them as the agent, mode 0600.
- **Who points at which session**: the runner keeps the main session id in
  `~/.metro/agent-session.json` (`SessionStore` in `packages/sdk-runner/src/session-store.ts`, with
  the unanswered inputs, interrupted inputs, worker tasks and context size). The daemon keeps each
  chat's session id in `<agents dir>/chat-sessions.json` (`ChatSessions` in
  `apps/daemon/src/chat/sessions.ts`, 2,000 chats, plus `hidden`). Both resume only when the file is
  on disk (`resumable()`, `chat-turn.ts`); otherwise they start fresh.
- **Who reads them**: the daemon's `/api/claude/projects`, `/sessions`, the transcript pages, the
  tool call and worker views (`claude/files.ts`, `tool-call.ts`, `worker-files.ts`), read as the
  agent through `agent-user/agent-fs.ts`; the page's Sessions and Transcript views and chat tool
  calls; `PUT` and `DELETE /api/claude/sessions/<id>` (no admin needed today); the `.metro` export
  and import (`sessions` section); the memory routine (`changedTranscripts` in
  `packages/cli/src/memory.ts`), which reads the week's changed transcripts on disk.
- **A transcript is not append-only** (Claude Code 2.1.287): removing a tombstone truncates the last
  64 KiB in place, or rewrites the whole file up to 50 MiB; a worktree move renames; local cleanup
  (off on boxes) renames. Resume reads the whole main file, keeping what follows the last compact
  boundary when it is above 5 MiB.
- **Sizes**: Tony's box about 0.4 GB (largest file 253.8 MB), Less's Mac 1.2 GB in 221 files.
  JSONL compresses about 5 to 10 times.
- **The SDK's `sessionStore` is not usable**: it loads the whole session into a temporary config
  folder without skills, agent definitions or `CLAUDE.md`. Checked 2026-12-08 on SDK 0.3.287.
- **Today any member reads every transcript that is not a chat's** on the box (`GET
  /api/claude/sessions…` needs a session, not admin). The new readers rule is stricter.

## How it works

### Tables (api.metro.box, one migration, shipped alone)

- `agent_sessions`: `id` (11 characters), `owner` (cascades with the organization), `agent`
  (cascades with the agent), `session` (Claude Code's id), `kind` (`main`, `chat`, `worker`,
  `other`), `chat` (a chat id or null, no foreign key), `parent` (the `agent_sessions` row of a
  worker's session, or null), `path` (the file's path under the project folder, for example
  `<id>/subagents/agent-<id>.jsonl`), `generation` (bumped when the file was rewritten before the
  last saved byte), `size` (bytes saved), `tail_hash` (SHA-256 of the last 64 KiB saved),
  `title` (sealed, the first prompt, for the list), `created_at`, `updated_at`, `deleted_at` (a
  tombstone: a deleted session is never uploaded again). Unique on `(agent, path)`.
- `session_chunks`: `session` (cascades), `generation`, `seq`, `offset`, `bytes` (plain length),
  `body` (gzip then sealed, `metro-session/v1`, the additional data naming the owner, the row, the
  generation and `seq`, so a chunk copied elsewhere does not open), `at`. Primary key
  `(session, generation, seq)`. A chunk holds at most 1 MiB of the file.
- `agent_session_state`: one row per agent: the runner's ledger (sealed) and the chat to session
  map (sealed), so neither `agent-session.json` nor `chat-sessions.json` is the source any more.
- Both cascade from `agents` and `organizations`, so deleting an agent or an organization deletes
  its sessions (the delete dialog says so). Moving an agent to another organization reseals its
  chunks with the new owner, as `memory/move.ts` does for memory.

### The box writes as Claude Code writes (step 3)

- **The daemon mirrors the project folder** (`sessions/mirror.ts`): every 10 seconds it lists the
  folder as the agent (one `find -printf`, names, sizes, times) and, for each `.jsonl` and
  `.meta.json` file that grew, reads the new bytes as the agent (`readRange`) and sends them. It
  keeps per file the saved size and the hash of the last 64 KiB saved. A file smaller than its
  saved size, or whose saved tail no longer hashes the same, starts a new generation and is sent
  again from byte 0; the old generation is deleted once the new one is complete.
- **One signed request carries many chunks**: `POST /api/agents/sessions/chunks` (`MetroAgent`),
  up to 4 MiB of body, at most one request a second, so the mirror never spends the agent's 600
  signed requests per 5 minutes that the approval relay and the inbox share. A chunk already saved
  (same row, generation and `seq`) is a no-op, so a retry or a replay changes nothing.
- **The first run uploads what is already on disk** (Tony's 0.4 GB), newest first, paced the same
  way, and says so in the log with counts only.
- **The runner and chats tell Metro which session they use**: the runner sends its ledger to the
  daemon when it changes, and the chat map is written to `agent_session_state` instead of
  `chat-sessions.json`. The daemon relays both, signed.
- **Nothing logs a transcript's text**, a chunk's content or a title; only ids, sizes and counts.

### The box fetches before it resumes (step 4)

- **The main session**: before the session watcher starts `metro agent`, the daemon reads the
  runner's ledger from Metro, fetches its session (only from the last compact boundary when Metro
  knows one, else the whole file) and writes it as the agent (`home-fs`), then the runner resumes as
  today. A box with no ledger in Metro starts fresh.
- **A chat**: before `metro chat` resumes a chat's session, the daemon fetches that session (and
  the workers it may resume) the same way. A chat whose session is not in Metro starts fresh, as
  today when the file is gone.
- **The working copy is not trusted as a source**: a file on disk that Metro does not know (a
  session made while the box could not reach Metro) is uploaded first, never ignored, and a
  session Metro has tombstoned is removed from disk.
- **A new or replaced box needs nothing more**: it fetches what it resumes, and the page never
  needed the old box.

### The page reads only Metro (step 5)

- api.metro.box answers the session list, the transcript pages (newest first, read from the last
  chunks, never the whole file), the tool call and the worker views, with the parsing that lives in
  the daemon today moved to a shared package both can use.
- **Readers** (decision 3): a chat's sessions and their workers to whoever may read that chat
  (`chat_members`, or everyone in the organization for an open chat) and to admins; every other
  session to admins only. A member's view of their chat's transcript hides nothing extra: what the
  agent did for that chat.
- **Delete** (admins, typed confirm): removes the rows and chunks, leaves a tombstone, and the box
  removes its working copy at its next mirror pass.
- **The `.metro` export and import** read and write sessions through api.metro.box.
- The box's `/api/claude/sessions…` routes stay for pages that still call them until every box
  runs the release of step 4, then go.

### The memory routine (step 4)

`metro memory` reads the week's changed sessions from the working copy as today: the mirror keeps
the working copy current for every session the box runs, and a session only in Metro was not
changed on this box this week.

## Steps

1. **Migration alone** (api deploy): the three tables, journal `when` above the last one. No code
   names them yet.
2. **api.metro.box routes**: the signed chunk upload, the signed fetch (whole file or from an
   offset), the signed state read and write, the page's list, transcript, tool call, worker and
   delete routes, with the readers rule. Tests on PGlite with the real migrations: sealing and its
   additional data, idempotent chunks, generations, tombstones, readers per chat, cascades and the
   organization deletion list.
3. **Box release, part 1**: the mirror and the first upload; the ledger and the chat map sent to
   Metro. The box still resumes from disk. Checked on one box first (Tony), counting what Metro
   holds against the folder.
4. **Box release, part 2** (the same release if step 3 proves out on Tony first): fetch before
   resume for the main session and chats, unknown files uploaded first, tombstones applied, the
   ledger and the chat map read from Metro.
5. **The page reads Metro**: Sessions, Transcript, chat tool calls and worker views, and export and
   import, from api.metro.box, gated with `olderThan` where a box route is still needed.
6. **Cleanup** once every box runs step 4: the box's session routes, `chat-sessions.json` and the
   page's box readers go; `CLAUDE.md` and `docs/CHATS.md` say where sessions live.

## Open points

- **Postgres size**: about 0.4 to 1.2 GB of files per agent today, about 5 to 10 times less once
  gzipped, and nothing is deleted by time. Worth watching in PlanetScale after step 3.
- **The runner's ledger holds unanswered inputs** (people's messages not yet consumed). Sealed in
  Metro like chat messages; check the size cap (it is 200 rows today).
- **Rewrite storms**: a whole-file rewrite of a 50 MiB file sends 50 MiB again. Rare (tombstone
  removal); watch the counts in step 3.
- **Later, from `docs/HOSTED-AGENTS.md`**: its own data key instead of `METRO_CONNECTORS_KEY`, and
  the host manager doing the mirroring instead of the daemon.
