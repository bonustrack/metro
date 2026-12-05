# Skills through mcp.metro.box (plan, 2026-12-05)

Every agent loads its organization skills from mcp.metro.box with a tool, the way it reaches
its connectors, and mcp.metro.box counts each load. The Skills page shows that usage. Follows
`docs/ORG-SKILLS.md` (skills stored and given in api.metro.box's Postgres) and the hosted
agents direction (`docs/HOSTED-AGENTS.md`).

## Decisions (Less, 2026-12-05)

- **Usage is counted on mcp.metro.box**, the way executor.sh keeps skills behind its one MCP
  server, not by each box.
- **Every agent loads skills through mcp.metro.box's tools, boxes included** (Less chose A over a
  hybrid where boxes keep skills on disk). Metro's own `metro`, `stage` and `memory` stay on
  disk, shipped with the CLI.
- **Usage starts at release**: no import of past uses from session files.
- **The main Skills page** (today "Choose a skill") shows uses over time, the most used skills,
  use per agent and unused skills, and takes GitHub sources, Copy to another organization and
  the storage line, which leave the bottom of the list.

## Why tools and not the MCP Skills extension

MCP has a standard for serving skills: SEP-2640, extension `io.modelcontextprotocol/skills`
(`skills/list`, `skills/get`, every file a resource with a SHA-256 digest; Final, 2026-09-13).
It does not fit yet, checked on 2026-12-05:

- **Claude Code does not load it.** The Claude Code bundled with the pinned Agent SDK (0.3.287,
  Claude Code 2.1.287) has the code (`McpSkillsFetcher`, `skills/list`, an archive cache by
  digest), behind the remote switch `tengu_mcp_skills`, default off and "not yet public". Boxes
  run with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, so the switch is never fetched. Claude
  Desktop, Cursor and VS Code do not load it either.
- **It cannot count uses**: hosts fetch a skill's files once and cache them by digest, so a
  server sees the first download, not each use.

When Claude Code ships the extension, mcp.metro.box can serve it as well, beside the tools.

## The tools

Two tools on mcp.metro.box, beside `tool_search` and `tool_call`, defined once in
`@metro-labs/http/mcp-server-tools` for both mcp.metro.box and the daemon:

- **`skill`** `{name, arguments?}`: answers the skill's `SKILL.md` (front matter removed), a list
  of its other files (path, size, executable), and its revision. **One call is one use**: a
  `skill_uses` row. `arguments` is what a person typed after `/name`, passed back in the answer
  the way Claude Code puts `$ARGUMENTS` in a skill; it is never stored.
- **`skill_file`** `{name, path, revision?}`: answers one file of the skill: text as text,
  anything else as an embedded resource blob (base64). Not a use. The answer says to save a
  script before running it. `revision` is the one `skill` answered (from Executor's design,
  executor.sh): when the skill changed since, the answer is a tool error asking to load it
  again, so a model never mixes files of two revisions.

**Discovery.** The `skill` description lists the agent's skills, one line each,
`<name>: <description>`, the way `tool_search` names the agent's connectors. Budget about 8,000
characters (Claude Code gives its own skill listing ~1% of the context); past it, descriptions
are cut to fit, never the names. Skills with `disable-model-invocation: true` are left out of
the list but still load by name (a person's `/name`). The tool carries
`_meta: {"anthropic/alwaysLoad": true}` so tool search never defers it. Claude Code cuts long
MCP tool descriptions; the box raises the limit with `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH`
in `headlessEnv` and the runner's environment (default measured before release). Another
client gets its default cut, and `skill` answers an unknown name with the full list.

**Who gets them.** An identity that may use mcp.metro.box today: a box's MCP token, or an
access key with the `connectors` scope, of an agent with or without a server. The skills are
the agent's own (`skill_agents`), read from Postgres on every call, like assignments. An agent
with no skills gets no `skill` or `skill_file` tool.

## Data (api.metro.box migrates)

- **Reads move to `packages/connectors`** so apps/mcp can use them: the agent's skills, a
  revision's files, and opening a blob (sealed with `METRO_CONNECTORS_KEY`, purpose
  `metro-skill/v1`, which mcp.metro.box already holds). Writes stay in apps/api.
- **`skill_uses`**: `id` (11 characters, `COLLATE "C"`, like `mcp_calls`), `owner`, `agent` (no
  foreign key), `agent_name`, `skill` (id, no foreign key), `skill_name`, `revision`, `origin`
  (`box` or `key`) and `token` (the access key id when `key`), `thread` (`main`, `worker`,
  `chat` when the box says so, else null), `by` (`model` or `person`), `at`. Index
  `(owner, at desc, id desc)` and `(owner, skill, at desc)`. Never the arguments or the
  contents. Kept for good, like `mcp_calls`.

## What step 1 built, and where it differs (2026-12-05)

Built: migration `0045_skill_uses`; the skill tables moved to `@metro-labs/connectors/db/skill-schema`
with the shared reads in `db/skills` (`agentSkills`, `revisionFiles`, `openSkillBlob`) and the file type
guess in `skill-files`, all of which api.metro.box now uses too; `skill_uses` in
`packages/connectors/src/db/schema.ts` with its store in `db/skill-uses`; the two tools on mcp.metro.box
(`apps/mcp/src/skills.ts`, `skill-store.ts`), and the two usage routes (`apps/api/src/skills/usage.ts`).

- **The skill tables live in their own file**, `db/skill-schema.ts`, re-exported by api.metro.box's
  schema: `db/schema.ts` would pass 400 lines with them, and they reference `organizations` and
  `agents`, so `schema.ts` cannot re-export them without an import cycle. `skill_uses` has no foreign
  key and sits in `schema.ts` as planned.
- **An agent's skills now also check the agent's own organization** (`agentSkills`), for
  mcp.metro.box and for api.metro.box's `GET /api/agents/<id>/skills` and the box delivery, which
  checked only the skill's.
- **`skill` answers text only, no `structuredContent`**: Claude Code shows the model only
  `structuredContent` when a result has one, and the skill must reach the model as written.
- **`arguments`** replaces every `$ARGUMENTS` in the skill (as Claude Code does), else is appended
  as `ARGUMENTS: <text>`; at most 20,000 characters.
- **An unknown name names only the listed skills**, so a skill hidden with
  `disable-model-invocation` is never shown to the model, even there.
- **`thread` and `by` are read from any caller's `_meta`** (a box's token or an access key): they
  only label a use and open nothing.
- **The listing** cuts every description that is too long to one shared length (the longest go
  first), names never, and puts no dash before a line.
- **Uses stay with the organization when an agent moves**: they count that organization's skills
  (unlike `mcp_calls`, which follow the agent). Deleting the organization deletes them.
- **The usage range is UTC days, today included**: `since` is the UTC midnight `days - 1` days ago.
  `recent` is the last 50 uses whatever the range; `skills` and `agents` are sorted by uses, then
  name.

## What step 2 built, and where it differs (2026-12-05)

Built: the page's Skills usage (`docs/rules/APP.md`, Skills usage): the client's `api/skill-usage.ts`
(`fetchSkillsUsage`, `fetchSkillUsage`, types that follow the two routes), the queries in
`lib/org-skill-queries.ts`, the words and the unused groups in `lib/skill-usage.ts`, the Skills page
(`SkillsHome` in `skills/SkillList.tsx`, `skills/SkillsUsage.tsx`, `skills/SkillsMore.tsx`), the list rows'
usage line, and a skill's Usage section (`skills/SkillUsage.tsx`). The chart is the connector calls'
`CallChart`, the tiles `CallTiles`.

- **The list rows always count 30 days** ("12 uses in 30 days · 2 d ago", "Last used <date>", "Never
  used"), whatever the switch on the page shows, so a row never changes when the range does. The page's
  switch starts on 30 days too, so the page and the rows read the same answer at first.
- **Unused never counts time before uses were counted**: a skill never used is quiet since it was added,
  but never since before 2026-12-05 (`USES_COUNTED_FROM`), the day `skill_uses` started. Without that,
  every skill made before release would read Never used as soon as one other skill was loaded. A skill
  added in the last 30 days is never listed, and the groups stay hidden until some skill was used once.
- **The empty sentences give the date** ("Uses are counted from December 5, 2026, each time an agent loads
  a skill through Metro.") rather than "from now on", which would turn false within days.
- **On a phone** the overview sits under the list on the Skills tab, with GitHub sources, Copy and the
  storage line after it; no new address. A phone row shows the skill's mark, its name and the usage line,
  no longer its description.
- **The GitHub sources page and the copy page are unchanged**; on a wide screen the list pane no longer
  selects a row while one of them is open.

## The box

- **The daemon forwards `skill` and `skill_file`** like `tool_search` and `tool_call`
  (`mcp-server/connector-tools.ts`): `UNGATED`, before scope and `policyGate`, same token, same
  errors. It passes the thread (`main`, `worker`, `chat`) when the runner tells it.
- **Skills leave the disk**: `OrgSkills` stops fetching, the runner drops the organization skill
  root from `additionalDirectories`, and `~/.claude/skills` keeps only Metro's three. A box on
  an older version keeps its native skills until it updates: api.metro.box keeps
  `POST /api/agents/skills` until every box runs the new version.
- **`/name` in a metro.box chat**: the chat turn rewrites a message that starts with an
  organization skill's name into a turn that loads it with `skill` (`by: person`), since Claude
  Code no longer knows that command.
- The guard already lets the main thread call `mcp__metro__*` tools other than `tool_call`;
  workers call anything.

## api.metro.box

- `GET /api/skills/usage?days=7|30` (members): `{days, since, total, perDay: [{day, uses}],
  skills: [{id, name, uses, lastUsedAt, agents, createdAt}], agents: [{id, name, uses,
  skills}]}`, from `skill_uses`. The skills with no use in 30, 60 and 90 days come from
  `skills[].lastUsedAt` (all time, null when never) and `createdAt`.
- `GET /api/skills/<id>/usage?days=7|30`: `{days, since, total, perDay, agents: [{id, name, uses,
  lastUsedAt}], recent: [{id, at, agent, agentName, by, thread, origin, revision}]}`, the last 50
  uses newest first. Exact rules in `docs/rules/HTTP-API.md`.

## The page

- **The main Skills page** (`#/<org>/skills`, nothing selected): Uses over time (7 or 30 days),
  Most used, Use per agent, Unused (no use in 30, 60, 90 days, or never), then GitHub sources,
  Copy to another organization and the storage line, which leave the list's foot.
- **Each row of the list**: "12 uses · 2 days ago", or "Never used".
- **A skill's page**: a Usage section: the chart, per agent, the last uses (agent, when,
  person or model, thread).
- **An agent without a server** can be given skills like any agent.

## Steps

1. **mcp.metro.box and the data**: the shared reads, `skill_uses`, the two tools, the usage
   routes. Nothing changes for boxes yet. Built on 2026-12-05, see What step 1 built.
2. **The page**: the overview, the list counts, the skill's Usage section, the moved links. Built on
   2026-12-05, see What step 2 built.
3. **A box release**: forward the tools, stop loading skills from disk, `/name` in chats, the
   description limit. Measure on one box first (`bun run sdk-runner-check`).
4. **Cleanup** once every box runs step 3: `OrgSkills`, the release folders, `POST
   /api/agents/skills` and the runner's skill generations.
