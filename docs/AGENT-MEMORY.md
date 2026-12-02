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

## Not covered here

- Memory for agents without a server (tools on mcp.metro.box), shared organization memory,
  search on the server.
