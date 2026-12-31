# Skills through mcp.metro.box (plan, 2026-12-05)

Every agent loads its organization skills from mcp.metro.box with a tool, the way it reaches
its connectors, and mcp.metro.box counts each load. The Skills page shows that usage. Follows
`docs/ORG-SKILLS.md` (skills stored and given in api.metro.box's Postgres) and the hosted
agents direction (`docs/HOSTED-AGENTS.md`).

## Decisions (Less, 2026-12-05)

- **Usage is counted on mcp.metro.box**, the way executor.sh keeps skills behind its one MCP
  server, not by each box.
- **Every agent loads skills through mcp.metro.box's tools, boxes included** (Less chose A over a
  hybrid where boxes keep skills on disk). Metro's own `metro`, `stage` and `memory` stayed on
  disk, shipped with the CLI, until the second round below.
- **Usage starts at release**: no import of past uses from session files.
- **The main Skills page** (today "Choose a skill") shows uses over time, the most used skills,
  use per agent and unused skills, and takes GitHub sources, Copy to another organization and
  the storage line, which leave the bottom of the list.

### Second round (Less, 2026-12-05): no skill on disk, no native skill anywhere

Emma, asked in a metro.box chat to "try a few skills", used Claude Code's own `Skill` tool on
`memory` and `stage`, and nothing was counted.

1. **The `metro` rules come from mcp.metro.box**, not from the installed package (chosen knowing
   mcp.metro.box deploys before boxes update).
2. **`stage` and `memory` go to every agent**: agents with a server, agents without one, and every
   access key (Cursor, a person's own Claude Code). Built in, read only, served by mcp.metro.box,
   each load counted in `skill_uses` like an organization skill.
3. **Native skills are blocked, nothing is imported**: Claude Code's own skill system is off on
   boxes (runner, chats, the memory routine), so anything in `~/.claude/skills`, skills an agent
   writes there itself included, is ignored. Metro stops writing its three skills there.

See What step 3b built.

**The rule for whoever edits `packages/cli/skills/METRO.md`, `STAGE.md` or `MEMORY.md`**: the text
mcp.metro.box serves reaches every box that asks, and mcp.metro.box deploys before boxes update.
So it must only name tools every live box has (`metro/rules` and the built-ins are asked only by
beta.356 and later; a tool added to the daemon in a later release must not be named until every box
runs it). The daemon sends its version (`x-metro-version`), so mcp.metro.box could pick a text per
version one day; it does not yet.

## The MCP Skills extension (added beside the tools, 2026-12-30)

MCP has a standard for serving skills: SEP-2640, extension `io.modelcontextprotocol/skills`
(`skills/list`, `skills/get`, every file a resource with a SHA-256 digest). On 2026-12-05 no app
loaded it, so Metro used tools only. On 2026-12-30 it works in Claude Code (terminal, VS Code,
Desktop's Code tab, since 2.1.331), in claude.ai chats through a connector, in OpenCode (on by
default since 2.6.0) and, as an experiment, in VS Code Copilot. Less decided to serve it **beside**
the tools, then to move Metro's own agents to it.

**Who still needs the tools**: Codex (openai/codex#48000 is open with no answer from its team),
ChatGPT, Cursor, and the Agent SDK, `claude -p` and any Claude Code with its own
`ANTHROPIC_BASE_URL`, which is every Metro agent.

**What a person sees**: `/metro:<skill>` in Claude Code, where `metro` is the name they gave the
server. Claude Code loads no MCP skill when `DISABLE_TELEMETRY` or
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set (feature flags are then never fetched), nor on a
Team or Enterprise plan before 2027-01-21 unless an admin turned it on.

**The standard only reads.** It cannot create or change a skill: `skill_save` stays the one way to
write.

### Step A: mcp.metro.box serves it (built 2026-12-30)

- **MCP 2026-07-28 beside the older versions** (`revision.ts`). A request is modern when it names
  its version in `_meta` or sends `MCP-Protocol-Version: 2026-07-28`; every other request is served
  exactly as before. A modern request is checked as the standard asks: a header that is missing or
  differs from the body is 400 (`-32020`), an unknown version 400 (`-32022`), a method Metro does
  not have 404 (`-32601`). `server/discover` declares the extension.
- **`skills/list`, `skills/get`, `resources/read`** (`skill-resources.ts`) only exist on 2026-07-28.
  They give exactly the skills the `skill` tool gives the same caller: an agent's, a member's
  shared ones, the built-ins by the same rule, and only what the askers of a chat turn may use.
  Bytes are the stored ones, so every digest matches; a file that is not exact UTF-8 goes as a blob.
- **`disable-model-invocation` skills are listed**, unlike in the `skill` tool's description: a
  person needs them after `/`, and the field travels in the front matter. Claude Code obeys it.
- **Left out of the list**: a name the standard refuses (a double or trailing dash,
  `anthropic-skills`) and a skill over 16 MiB. The `skill` tool still loads them.
- **A use is one read of `SKILL.md`**, not one `skills/get`: Claude Code 2.1.358 never calls
  `skills/get` on a server added directly, and reads `SKILL.md` at every load (measured). An app
  that caches the file is counted once per download.
- **An app can show a skill twice**, natively and through the `skill` tool. Both give the same
  skill and each load counts once. The tools stay in `tools/list`, as Anthropic asks, because a
  server cannot tell whether an app will load skills.

### Step B: Metro's own agents are a client of it (built 2026-12-31, reaches a box with its next update)

The Agent SDK loads no MCP skill, so the daemon is the client (`mcp-server/skill-client.ts`). It
gives its sessions (the agent's, Claude, Codex and Gemini chats, the memory routine) the same
`skill` and `skill_file` tools, now its own instead of forwarded. The model still needs a tool to
load a skill; `/<skill>` on metro.box keeps working.

- **The tools** are built from `skills/list` with `skillTools`, at each tool refresh. A failed list
  keeps the last ones. The two tools mcp.metro.box serves in `tools/list` are ignored.
- **A load** sends `skills/get` and `resources/read` together, checks the file's size and SHA-256,
  and answers. Two tries, since a skill can change between the two answers; then the tool answers
  that Metro cannot be reached, never an unchecked file.
- **The words are one copy** (`@metro-labs/http/skill-answers`), used by the daemon and by the
  tools of mcp.metro.box. `apps/mcp/test/skill-client.test.ts` runs the daemon's client against the
  real mcp.metro.box code and compares every answer with the served tool's.
- **What only a box gets**: an entry's `_meta` carries `box.metro/revision` and
  `box.metro/executable` (the standard has no field for either), and its list keeps the names the
  standard refuses and the skills over 16 MiB. An outside app gets neither.
- The `x-metro-skills`, chat askers, thread and `by` marks travel in the same headers and `_meta`,
  so a use is counted as before: one `SKILL.md` read, one row.
- **mcp.metro.box must be deployed before a box takes this version.** An older daemon keeps using
  the served tools, so nothing changes for it.

### Step C: cleanup, once every agent runs step B

mcp.metro.box stops offering `skill` and `skill_file` to boxes. It keeps both for the apps above
until they load the standard.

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

A third tool, **`skill_save`**, lets an agent save its own skills (2026-12-13, see Saving a skill).

**Discovery.** The `skill` description lists the agent's skills, one line each,
`<name>: <description>`, the way `tool_search` names the agent's connectors. Budget about 8,000
characters (Claude Code gives its own skill listing ~1% of the context); past it, descriptions
are cut to fit, never the names. Skills with `disable-model-invocation: true` are left out of
the list but still load by name (a person's `/name`). The tool carries
`_meta: {"anthropic/alwaysLoad": true}` so tool search never defers it. Claude Code cuts long
MCP tool descriptions at 2,048 characters; the box raises the limit to 10,000 with
`CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` in `headlessEnv` and the runner's environment (measured,
see What step 3 built). Another client gets its default cut, and `skill` answers an unknown name
with the full list.

**Who gets them.** An identity that may use mcp.metro.box today: a box's MCP token, or an
access key with the `connectors` scope, of an agent with or without a server. The skills are
the agent's own (`skill_agents`), read from Postgres on every call, like assignments. An agent
with no skills gets no `skill` or `skill_file` tool, unless Metro's own `stage` and `memory` are
given to it (every access key, and a box that says it takes them: see What step 3b built).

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

## What step 3 built, and where it differs (2026-12-05)

Built: the daemon forwards `skill` and `skill_file` (`mcp-server/connector-tools.ts`,
`mcp/tool-dispatch.ts`, `mcp/tool-catalog.ts`), the runner says which thread loaded a skill
(`packages/sdk-runner/src/skill-threads.ts`), skills left the disk (`OrgSkills` is no longer
started, the runner adds no skill root), `/name` in a metro.box chat loads an organization skill
(`chat-skill-load.ts`, `turnContent` in `chat-request.ts`), and the description limit.

- **The box lists the two tools only while mcp.metro.box lists them** (`servedTools`): read
  every 5 minutes and after the token is registered, like `tool_search`'s description, so an agent
  given its first skill sees the tool within 5 minutes. Their description, schema, annotations and
  `_meta` are kept as served (`skill` always loaded, `skill_file` not), while `tool_search` and
  `tool_call` keep the box's `anthropic/alwaysLoad`. Both are group `read`, in `UNGATED`, with no
  `approval` field, and their group is declared even before the server lists them. **A call while
  the box lists no such tool is refused on the box** (`unknown tool: skill`) and never reaches
  mcp.metro.box, so a box with mcp.metro.box off (`METRO_MCP_SERVER_URL` empty), not enrolled, or
  an agent with no skills simply has no organization skills.
- **The daemon writes `_meta` itself** (`skillUseOf`, `skillUseMeta` in `@metro-labs/core/skill-use`,
  where the tool names and the two keys moved from `@metro-labs/http`): `box.metro/by` is `person`
  only when the caller said so, else `model`; `box.metro/thread` is `chat` for any call from a
  metro.box chat (the side session the `x-metro-chat` header opens), else the caller's `main` or
  `worker`, else nothing (a caller cannot claim `chat`). Nothing else of the caller's `_meta`
  goes on. Errors use the connector tools' wording; nothing logs arguments or results.
- **Thread detection, measured on Claude Code 2.1.287 (Agent SDK 0.3.287) with a fake model
  endpoint, no paid call**: Claude Code's `tools/call` to an MCP server carries only
  `_meta: {"claudecode/toolUseId": …, progressToken}`; its `claudecode/agentId` goes to one
  first-party server only. An SDK `PreToolUse` hook gets the same tool use id and `agent_id`, set
  exactly in a subagent, and Claude Code waits for it before the call; an SDK message naming the
  tool use reaches the runner through its message queue, with no order promised against the call
  (in the probe the worker's message came after its hook). So the runner registers a `PreToolUse` hook on `mcp__metro__skill` (`SkillThreads`, through
  `runnerOptions`' `hooks`), and its in-process `metro` proxy adds `box.metro/thread` (`main` or
  `worker`) to the call with that id (at most 256 ids waiting, oldest dropped). The chat needs no
  hook: the daemon knows a chat by its session.
- **Skills leave the disk**: boot no longer starts `OrgSkills` (nor the one-time import, which
  ran inside it), so nothing is fetched or staged, and `GET /api/claude/skills` (and the admin's
  `POST /api/claude/skills/sync`) answers `org: null, orgSkillsVia: "mcp"`, the page's marker for
  a box that loads organization skills through Metro (see The page and both kinds of box). The
  runner and `metro chat` add no `~/.claude/metro-skills` to `additionalDirectories`
  (`skill-roots.ts` is gone) and `metro agent` runs no `SkillsRefresh`. **The old folders are left
  on disk for step 4**: `/var/lib/metro/skills/releases` and `~/.claude/metro-skills` are read by
  nothing now. The code step 4 deletes (`OrgSkills`, `org-skills-release.ts`, `skills-import.ts`,
  `local-skills.ts`, the runner's `SkillsRefresh` and `skills-files.ts`) stays, unwired, with its
  tests. A box whose one-time import had not removed a moved folder from `~/.claude/skills` keeps
  that folder (Claude Code loads it as a local skill, beside the organization copy in `skill`);
  every box ran beta.347 or later for days, so none is expected.
- **`/name` in a metro.box chat**: when the last message of a turn starts with `/<name>`, the name
  is shaped like a skill name and Claude Code lists no command of that name, `metro chat` loads it
  itself: one `tools/call` of `skill` with the rest of the message as `arguments` and
  `box.metro/by: person`, through its own short MCP session with the daemon (the agent key and the
  `x-metro-chat` header, so the use counts as `chat`; ended with a DELETE), 30 s at most. The
  answer goes after the people's `<chat-message>` tags as one more text block, `Metro loaded the
  skill <name> of your organization with the skill tool, because the person asked for /<name>:`
  and the skill text, any `<chat-message` in it broken up. An error answer (no such skill), a
  daemon that does not answer or an empty answer leaves the message as text. A name Claude Code
  knows (Metro's `metro`, `stage`, `memory`, any folder in `~/.claude/skills`) keeps its slash
  command, as before. `CHAT_RULES` says both ways.
- **`/name` in the main session**: not rewritten. A chat network message reaches the runner
  wrapped in a `<channel>` block, so Claude Code never ran it as a command; the model reads
  `/name` as text and loads the skill with `skill` itself (the tool description and the `metro`
  skill tell it to), counted `by: model`.
- **The description limit, measured on the same Claude Code with a fake model endpoint**:
  `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` (whole digits, at least 1) is the cut for every MCP
  tool description and for server instructions, default 2,048 (`… [truncated]` added). A
  9,003-character description reached the model as 2,061 characters by default and whole with
  `10000`, for an in-process SDK server and for an HTTP server alike, and 5,000 characters of
  server instructions came through whole with it. The box sets `10000` in `headlessEnv`
  (`descriptionLengthEnv`) and as a default of `runnerEnv` and `chatEnv` (`MCP_DESCRIPTION_MAX`);
  a value already set wins. A full listing (64 skills, longest names) is about 8,600 characters
  (`packages/http/test/mcp-server-skills.test.ts`). `MCP_INSTRUCTIONS` keeps its 2,048 rule for
  other clients and older boxes.
- **The rules**: the `metro` skill says organization skills load with `skill` in a worker, and a
  person's `/<skill>` means have a worker load it (`PRIOR_METRO` holds the previous text).
  `MCP_INSTRUCTIONS` is unchanged (1,953 characters; the tool's own description says it). The
  guard already lets the main thread call `mcp__metro__skill` and `mcp__metro__skill_file`
  (`packages/cli/test/hooks.test.ts`).
- **The page and both kinds of box** (the page deploys when this merges, boxes update later):
  - **The chat composer's `/` list** (`chatSkillChoices`, `fetchChatSkills({host, agent})` in the
    client's `api/chat-skills.ts`, `skillsSourceOf` in `lib/chat-queries.ts`) reads two sources at
    once: the box's `GET /api/claude/skills` and api.metro.box's `GET /api/agents/<id>/skills`
    (every skill given to the agent, `disable-model-invocation` ones included, so a person may pick
    any skill they can type), under an organization query key. It lists the box's own skills
    first (Metro's three and anything local, which keeps the slash command in a chat), then the
    organization's, then an older box's `org.skills` only for a name neither named (a skill the box
    still has loaded); each name once. A failed read of one source keeps the other; only both
    failing shows the menu's "could not be loaded" line.
  - **The agent's Skills tab** (`serverWords` in `lib/agent-skills.ts`, `AgentSkills.tsx`): a box
    that answers `orgSkillsVia: "mcp"` shows "The agent loads these skills from Metro when it needs
    one", with the note that a change applies at its next load and a new skill reaches its list
    within 5 minutes, no Sync now and no "Waiting for the server" on any row (`throughMetro` on the
    client's `SkillListing`, which then ignores any `org`). An older box keeps its sync wording
    ("Loaded on the server …", "Waiting for the server", its problem, Sync now), and a daemon that
    answers neither keeps "This server does not load organization skills yet".
  - **A local skill with the same name still shows as taking priority**: Claude Code lists it next
    to the `skill` tool's copy, and a chat's `/name` runs the local one, so the row's warning stays
    true.
  - The page calls the box the way it did (`GET /api/claude/skills`), so `scripts/compat/probe.ts`
    gains nothing.

## What step 3b built: Metro's own skills through mcp.metro.box (2026-12-05)

- **One copy of the texts**, `packages/cli/skills/` (`METRO.md`, `STAGE.md`, `MEMORY.md`). The
  mcp.metro.box image copies that folder (the root `Dockerfile`'s `mcp` stage, an exception in `.dockerignore`,
  which drops every other `*.md`; every merge to `main` redeploys). The CLI
  package now ships `skills/METRO.md` only, the fallback copy of the rules.
- **The built-ins on mcp.metro.box** (`apps/mcp/src/builtin-skills.ts`, read once at boot; a missing
  or empty file stops the start, so the deploy fails and the old machine keeps serving): `stage` and
  `memory`, listed first in `skill`'s description after the line `stage and memory are Metro's own,
  read only.`, and loaded as `Skill <name>, one of Metro's own skills, from metro.box.` then the body
  (front matter removed, `arguments` handled like an organization skill's). They have no other files:
  `skill_file` answers a tool error saying so. Each load is one `skill_uses` row under a reserved id,
  `metro:stage` or `metro:memory` (`builtinSkillId`; a `:` never appears in an 11-character id), at
  revision 1. Organization names were already reserved, so they never collide.
- **Who gets them**: every access key (`memory` only with the key's `memory` scope, since 2026-12-06), and a box's own token only when the request carries
  `x-metro-skills: builtin`, which the daemon sends on every request from this release on, with
  `x-metro-version` (`askServer`). A beta.355 box sends neither, so it sees its organization skills
  only, exactly as before, and keeps its three native copies until it updates: nothing is listed
  twice. With the signal, an agent with no organization skill still gets `skill` and `skill_file`.
- **The rules** are the JSON-RPC method `metro/rules` on the same MCP endpoint, for a box's own token
  only (an access key gets -32601; keys keep `KEY_INSTRUCTIONS`). It answers `{rules}`, the body of
  `METRO.md`, logs the box's version, and is never a skill use.
- **The daemon** answers `GET /mcp/rules` (the agent key, beside `/mcp/memory`; the request must not
  come through a proxy) with `{rules, from}`: mcp.metro.box's text (10 s), else the installed
  package's `skills/METRO.md` with an info line naming why (mcp.metro.box off, not enrolled, refused
  or unavailable), else 503. Only the daemon holds the MCP token.
- **The runner** fetches it once at start (15 s) and puts it in its system prompt
  (`# Metro's standing rules`, after the owner's prompt, before the memory section and the front
  rules), so it survives compaction; when the daemon cannot answer, it reads the package copy that
  `metro agent` names (`METRO_RUNNER_RULES_FILE`) and logs a warning. The runner marks its session
  `METRO_SESSION=agent`, so `session-start.mjs` stands aside there, as it does for chats and the
  routine; a Claude Code someone starts by hand as the agent still gets the package copy from the
  hook (the guard still applies to it). `session-start.mjs` no longer reads `~/.claude/skills/metro`.
- **Native skills off, measured on Claude Code 2.1.287 (SDK 0.3.287) with a fake model endpoint**
  (a probe skill in `~/.claude/skills`, its description and body searched in every request):
  `disallowedTools: ['Skill']` removes the tool, the listing and the system prompt's line about
  `/<skill>`, but a message starting with `/probe` is still expanded into the skill's text (that is
  slash-command dispatch, not the tool). `skills: []` hides the listing only. `--disable-slash-commands`
  stops everything but also refuses built-ins, so `/compact isn't available in this environment`:
  the runner compacts by sending `/compact`, so not for SDK sessions. `verbatimPrompts` sends `/compact`
  to the model as text. `strictPluginOnlyCustomization` in `settings.json` is ignored (managed tier
  only). What works: **the runner and `metro chat` pass `disallowedTools: ['Skill']` plus
  `managedSettings: {strictPluginOnlyCustomization: ['skills']}`** (the SDK's `--managed-settings`:
  no skill folder is loaded at all, `/probe` reaches the model as text with Claude Code's "no command
  with that name" note, `/compact` still compacts) **and `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1`**
  (bundled skills such as `/dataviz` are gone; `doctor` and `plugin-authoring` stay typable, never
  listed, and no message reaches a session raw: chat lines arrive in `<channel>` or `<chat-message>`).
  **The memory routine adds `--disable-slash-commands`** (its `--tools Read,Glob,Grep` already drops
  the tool and the listing; it sends no built-in command). The `managedSettings` tier is dropped if an
  admin tier (MDM, `managed-settings.json`) ever exists on a box; none does. `settingSources` stays
  `['user', 'project', 'local']`, so `WORKER_AGENT` in `~/.claude/agents` and the hooks still load.
- **Setup** (`claude/setup.ts`) writes no skill. At every boot it removes, as the agent through
  `home-fs`, Metro's own copies: `metro`, `metro-orchestrator`, `stage` and `memory` in
  `~/.claude/skills`, only when the folder holds just a `SKILL.md` whose sha256 is in `SHIPPED_METRO`,
  `SHIPPED_STAGE` or `SHIPPED_MEMORY` (the old `PRIOR_*` sets, frozen, plus beta.355's three texts
  and two older texts git history had that the sets missed: STAGE `2c1abd63…`, MEMORY `1154bd0c…`).
  An edited copy, a copy with other files and every other folder stay, ignored. The setup status
  answers `metroSkills: "mcp"` instead of `skill`, `stage` and `memory`, and `GET /api/claude/skills`
  adds `localSkills: "ignored"`.
- **The memory routine**: the cron line names no skill file any more (an older line is rewritten at
  boot, and `metro memory` ignores the old `~/.claude/skills/memory/SKILL.md` argument). Before it
  starts Claude Code, `metro memory` loads `memory` with `skill` through the daemon's `/mcp/memory`
  (forwarded with `box.metro/by: model` and no thread, so the use counts with thread null), and puts
  the text in its prompt between `<memory-skill>` tags. A failed load skips the run with
  `skipped: the memory skill could not be loaded from Metro with the skill tool (<reason>); it runs
  again next time`. `metro memory <file>` still reads that file. The routine's tool set did not grow:
  Read, Glob, Grep and the four memory tools, never Bash. **Deviation**: the plan had the model call
  `skill`; the CLI does it, so a failed load is known before any model call and the run skips with a
  clear line, as it did for a missing file.
- **Chats**: every last message starting with `/<name>` shaped like a skill name goes through `skill`
  (built-ins included, `skillCallOf`); the native path (`skillNamesOf`, `sessionSkills`,
  `skillCommandText`, `commands_changed`) is gone. The loaded block now reads `Metro loaded the skill
  <name> with the skill tool, because the person asked for /<name>:`. A name with no skill stays text.
- **The page**: an agent's Skills tab shows From Metro from a static list (`METRO_OWN_SKILLS` in the
  client's `api/metro-skills.ts`: `metro` with page words for the rules, `stage`, `memory`; an agent
  without a server shows `stage` and `memory`), never the box listing, so the old `metro` description
  ("Loaded at every session start by a metro hook; edit it here…") no longer shows. A local skill
  shows as taking priority only on a box that does not answer `localSkills: "ignored"`. The chat
  composer's `/` list is `stage`, `memory` and every skill api.metro.box says the agent has; it no
  longer reads the box (a beta.355 box still runs `/stage` natively). The Harness setup reads
  `metroSkills: "mcp"` as every skill in place.
- **Usage**: `GET /api/skills/usage` adds `builtins: [{id, name, uses, lastUsedAt, agents}]`, both
  built-ins always, sorted like `skills`. Their uses were already in `total`, `perDay` and `agents`.
  The page counts them in the tiles (Skills used `n of m` includes them) and in Most used (marked
  `Metro's own skill`, no link: there is no skill page for them), and never in Unused.

## What step 4 built: the cleanup (2026-12-06)

Every live box ran beta.356 (checked 2026-12-06), so nothing called the old paths any more.

- **The box**: `OrgSkills` (`claude/org-skills.ts`, `org-skills-release.ts`), the one-time import
  (`skills-import.ts`, `local-skills.ts`) and the box listing of `~/.claude/skills` (`claude/skills.ts`,
  `GET /api/claude/skills`, the admin's `POST /api/claude/skills/sync`) are deleted; both routes answer
  like any unknown `/api/claude` path (404 for the GET, 405 for the POST). `claude/setup.ts` no longer
  removes Metro's own copies (`SHIPPED_METRO`, `SHIPPED_STAGE`, `SHIPPED_MEMORY` and their fixtures went,
  and the report lost `removed`), so the setup never touches `~/.claude/skills`. Metro's `skills` folder
  is no longer kept open to the agent (`closeMetroHome`, `openMetroHome`, `scripts/secret-modes.sh`).
- **What the old delivery left** (`claude/skills-leftovers.ts`, at boot right after the GitHub source
  cleanup, never fatal, every error a warning, one info line naming what went): `org-skills.json` and
  `skills-imported.json` in `<agents dir>` with their `.tmp-<pid>` files (regular files only); Metro's
  `<skills home>/releases` (`/var/lib/metro/skills`, `METRO_SKILLS_DIR`, or `~/.metro/skills` on a box
  without an agent user) and then that folder when empty; and the agent's `~/.claude/metro-skills`, as
  the agent (`removeHome`; skipped while an expected agent user is missing, like `metro-github`). A
  symlink, or anything that is not a real folder or file, is left alone with a warning, and its target
  is never touched. **`~/.claude/skills` is never touched**: owners keep backups there.
- **The runner**: `SkillsRefresh` (`skills.ts`), `skills-files.ts` and `skill-work.ts` are deleted with
  their wiring in `Runner` (input and compaction no longer wait on a skill reload), and the shared-call
  check lost its `--skills` fixture. `skills-off.ts`, `skill-threads.ts`, `chat-skill-load.ts` and
  `chat-skills.ts` stay.
- **`metro memory`** names no skill file: it always loads `memory` with Metro's `skill`. Any argument is
  ignored, so an old crontab line that still named `~/.claude/skills/memory/SKILL.md` runs as before
  (beta.356 already rewrote those lines at boot).
- **api.metro.box**: `POST /api/agents/skills` and `POST /api/agents/skills/import` are deleted
  (`skills/agent-api.ts`, `deliver.ts`, `import.ts`, `db/skill-imports.ts`, `giveSkill`, and
  `import-source.ts`, which only the import used; the organization's GitHub sources are untouched).
  **No migration**: the `skill_imports` table stayed, unused (dropped by `0072_drop_skill_imports` on 2026-12-18), and so does the `import` origin of the
  skills the import saved. Core's `skill-source` keeps only the limits, the name and path checks and
  `SkillSource`; `skillSetHash`, `skillGeneration`, `orgSkillsRoot`, `skillRelease` and `withSkillName`
  went.
- **The page**: the agent's Skills tab reads nothing from the box: the organization skills given to the
  agent, a Server group that always says "The agent loads these skills from Metro when it needs one"
  (with the note that a change applies at its next load and a new skill reaches its list within 5
  minutes), and Metro's own skills. No shadow warning, no Sync now, no waiting rows and no refused
  import rows (`lib/agent-skills.ts` and the client's `api/box-skills.ts` went). The client's Harness
  setup has no `skill`, `stage` or `memory` (the daemon still answers `metroSkills: "mcp"`, which the page
  no longer reads), and its Standing rules row always shows. `scripts/compat/probe.ts` no longer calls
  the listing. A tab opened before this page release keeps asking a box that updated for
  `GET /api/claude/skills` and shows its Server group as an error with Retry until it is reloaded.
- **Not done**: `chat-skill-load.ts` still opens its own short MCP session with the daemon; moving it
  into the daemon's own session stays a possible follow-up.

## Saving a skill: `skill_save` (2026-12-13)

Less's decisions and the data are in `docs/ORG-SKILLS.md`, Agents save their own skills. On
mcp.metro.box:

- **Who gets it**: every agent identity that may use connectors: a box's own token and an access key
  with `connectors`, of an agent with or without a server, listed after `skill` and `skill_file` (or
  after `list_connectors` when those are not listed) and before `memory`, even for an agent with no
  skill yet, and, since 2026-12-31, the own key of an organization admin (see Admins save with their
  own key). Never the own key of another member (not listed, and a call is the JSON-RPC unknown tool
  error), and never a key with `memory` only.
- **The definition** (`skillSaveTool` in `@metro-labs/http/mcp-server-tools`): a write that is not
  destructive (`readOnlyHint: false`, `destructiveHint: false`), `_meta: {"box.metro/forward": true}`,
  a fixed description of about 1,300 characters (under Claude Code's default 2,048 cut) saying that a
  saved skill is in the `skill` tool's list in every session and in the chats' "/" list right away,
  and never to write a skill to `~/.claude/skills`. Not always loaded: tool search finds it, and the
  `skill` tool's description (always loaded) ends its first paragraph with "To make or change a skill
  of this agent, save it with skill_save." for an agent. It lives in
  `@metro-labs/http/skill-save-tool` since 2026-12-31.
- **The input** (`skillSaveRequestOf` in `@metro-labs/http/mcp-server-protocol`, checked before
  anything is read): `name` (the `SKILL_NAME` shape), `files` (at most 512 `{path, text}`, path 1 to
  240 characters, text with no NUL), `remove` (at most 512 paths); no other key, at the top or in a
  file (but `revision`, optional, since 2026-12-31: a save on an older revision than the current one is
  refused); something to write or remove; a path never in both; at most 3 MiB of text in one call
  (`SKILL_SAVE_TEXT_MAX`, below mcp.metro.box's 4 MiB body), since files not listed are kept and a big
  skill can be saved in several calls. Text only: a file is stored as its UTF-8 bytes.
- **The save** (`own-skills.ts`, through `SkillStore.save`): the name is checked (`checkSkillName`,
  so `metro`, `stage` and `memory` are refused), then the skill of that name in the organization:
  - none: a new skill from the files (`SKILL.md` among them, else the check refuses it; `remove`
    alone answers that no such skill exists yet), `origin = 'import'`, `created_by` the agent,
    revision 1 with `created_by` null, and one `skill_agents` row for the agent (`created_by` the
    agent), within the agent's 64 skills and 32 MiB, all in one transaction under the organization's
    skill lock;
  - one the agent made (origin `import`, `created_by` its id) and still has: the previous revision's
    files not listed and not removed are kept by their SHA-256, the listed ones written (a rewritten
    path keeps its executable mark), and `commitRevision` makes the next revision, or none when the
    files are the same; the skill's id and revision are read again under the lock, and a change in
    between answers to call again;
  - otherwise a tool error: from GitHub ("changes only in its repository"), made by a person on
    metro.box ("only an admin can change it, on the Skills page"), another agent's, or its own but taken
    away by an admin; each ends "Save yours under another name."

  The checks, the limits (5 MiB a file, `SKILL.md` 256 KiB, 512 files, 32 MiB a skill, the agent's 64
  skills and 32 MiB, the organization's 24 MiB with every revision) and the sealing are a page save's
  (`@metro-labs/connectors/skill-save`). A failed check is a tool error with the check's own sentence.
- **The answer**: one text block (`Saved the new skill <name>, revision 1, given to this agent only.`
  with the note that a new skill is shared with admins only until an admin shares it, or `Saved the
  skill <name>, revision <n>.`, or that nothing changed, then where it is listed, then its files with
  their bytes) and `structuredContent` `{name, revision, created, changed, message, files: [{path,
  size}]}`, which holds the sentence too since Claude Code shows the model only `structuredContent`.
- **The log**: one info line per save, `mcp: a skill was saved` or `mcp: a skill save was refused`,
  with the agent, the skill name, the revision (null when refused), the number of files the call
  wrote and the outcome (`created`, `changed`, `unchanged`, `refused`). Never a path's contents.
- **The box** (`apps/daemon/src/mcp/forward-tools.ts`): `skill_save` is forwarded like any marked tool
  (group `write`, `UNGATED`, no `approval` field, `box.metro/thread` and the chat's askers in `_meta`,
  which a save ignores). After a call that answered without `isError`, the daemon reads the tool list
  again (`refreshConnectorTools`) before it answers, so the new or changed skill is in the `skill`
  tool's description and every live session is told (`notifications/tools/list_changed`). A box from
  before this release forwards the tool too and catches up at its 5-minute read.
- **Not done**: a chat's askers do not restrict a save (decision 1: whoever asked). The page still
  labels an agent's skill "Moved from an agent" (the `import` origin's words).

### Admins save with their own key (2026-12-31)

Less is moving every local skill of his computer to Metro, and a person's own key could only read. An
organization admin connected as themselves (a member key with `connectors`, Sign in with Metro as
Yourself) now gets `skill_save` too, with the rights of the Skills page:

- **A new skill** has `origin = 'page'` and the admin in `created_by`, on the skill and its revision. It
  is given to no agent and shared with admins only.
- **Any skill but a GitHub one can change**, an agent's own included, which stays that agent's
  (`origin` and `created_by` do not move). The revision names the admin.
- **`revision` is required to change a skill**, as on the page: without it, or with an older one,
  nothing is saved and the answer says to load the skill first. For an agent it stays optional.
- **The role is read at each request**, so a person who is no longer an admin loses the tool at once.
- **Every admin key made before this release gains it.** The consent page and the key page say so.
- Agents keep their rule: they change only the skills they made.

Tests: `apps/mcp/test/skill-save-admin.test.ts`, `skill-save.test.ts`, `skill-save-refusals.test.ts`,
`apps/daemon/test/mcp-server-skill-save.test.ts`, `packages/http/test/mcp-server-skills.test.ts`.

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
   description limit. Measure on one box first (`bun run sdk-runner-check`). Built on 2026-12-05,
   see What step 3 built.
3b. **Metro's own skills**: the built-ins, `metro/rules`, native skills off, no skill on disk. Built
   on 2026-12-05, see What step 3b built. Check on one box first (`bun run sdk-runner-check`).
4. **Cleanup** once every box runs step 3b: `OrgSkills`, the release folders, `POST
   /api/agents/skills` and the runner's skill generations (`skills.ts`, `skills-files.ts`,
   `SkillsRefresh` in `Runner`); the removal of Metro's copies in `claude/setup.ts` with its
   `SHIPPED_*` sets and fixtures; `metro memory` ignoring the old cron path; the box listing of
   `~/.claude/skills` (`claude/skills.ts`, `GET /api/claude/skills`) and the page's reads of it
   (shadow warning, sync wording, the box's `org` list); the old `skill`, `stage`, `memory` fields in
   the client's Harness setup; `chat-skill-load.ts` could move to the daemon's own session. Built on
   2026-12-06, see What step 4 built (`chat-skill-load.ts` did not move).
5. **The MCP Skills extension**: steps A, B and C in The MCP Skills extension. Step A built on
   2026-12-30.
