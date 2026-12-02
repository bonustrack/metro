# Agent memory in Metro's database (plan, 2026-12-02)

Each agent's memory moves from its box (Claude Code's auto memory folder,
`~/.claude/projects/-home-agent/memory/`) into api.metro.box's Postgres, as skills did
(`docs/ORG-SKILLS.md`). It follows the Memory section of `docs/HOSTED-AGENTS.md`, with the box's
daemon in the host manager's place, so the same tables serve hosted agents later.

## Decisions (Less, 2026-12-02)

- **Postgres is the single source of truth.** A box holds a read-only copy rebuilt from it.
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
- `GET /api/agents/<id>/memory/<note>`: text and its versions; `GET …/versions/<n>`.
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
- **The `memory` skill** (`packages/cli/skills/MEMORY.md`) says the same; its old hash goes in
  `PRIOR_MEMORY`.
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
- A box that has not moved yet keeps today's pages (`olderThan` gate on the step 2 release).

## Steps

1. **Data and page**: migration, page routes, agent routes, import route, the page reading
   api.metro.box. Boxes untouched; an agent shows its database memory once it has moved.
2. **The box** (a release): memory tools, the local copy, the runner's prompt, the skill, the
   routine, the one-time move. One box first.
3. **Cleanup** once every box moved: the box's memory routes and the old page paths.

## What step 1 built (2026-12-02)

Built: migration `0042_agent_memory` (`memory_notes`, `memory_revisions`, `memory_imports` and the
sequence `memory_notes_seq`), the store (`apps/api/src/db/memory.ts`), the page and agent routes
(`apps/api/src/memory/`), the path rules (`@metro-labs/core/memory-path`) and the set hash
(`@metro-labs/core/memory-set`) the box will share, the client (`@metro-labs/client/api/agent-memory`)
and the page (`apps/app/src/components/Memory.tsx`, `components/memory/`). Routes and shapes are in
`docs/rules/HTTP-API.md`, the pages in `docs/rules/APP.md`. Where it differs from the plan:

- **The tables are `apps/api`'s**, like skills and chats: only api.metro.box reads them. When memory
  for agents without a server reaches mcp.metro.box, the table definitions move to
  `packages/connectors` with no migration.
- **More columns**: `memory_notes.seq` (from one Postgres sequence, taken under the agent's lock, so
  it only grows and is never reused), `memory_revisions.deleted` (a deletion has no `content` and no
  `sha256`), and `memory_imports` holds the owner, the import answer sealed (it names refused paths)
  and the two counts.
- **`<note>` in the page routes is the note id**; the list gives each note's id and path.
- **"Moved" is the import**: until `memory/import` ran, the list answers `moved: false` and every
  write, from the page or the agent, answers 409. The page needs no `olderThan` gate: it follows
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

Open questions for step 2:

- After a move to another organization the box gets `agent_key_missing` and enrolls again; it finds
  its memory still there (`moved: true`, the same set hash), so it only needs to keep its copy.
- The memory tools answer 409 until the import ran: if the import fails at boot (network, a 5xx),
  should the daemon keep the old folder writable, or refuse memory writes until it works?
- How the daemon tells `routine` from `agent` (the routine's MCP server is its own, so the daemon can
  mark its calls).
- Where the box keeps its `seq` cursor and manifest (Metro's folder, like `org-skills.json`).

## Not covered here

- Memory for agents without a server (tools on mcp.metro.box), shared organization memory,
  search on the server.
