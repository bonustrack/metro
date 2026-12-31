# Organization skills (plan, 2026-12-02)

Skills move from each box's `~/.claude/skills` to the organization, kept in api.metro.box's
Postgres and given to agents like connectors. This is the "Skills" part of
`docs/HOSTED-AGENTS.md`, built now for today's boxes so it carries over to the agent host.

## Decisions (Less, 2026-12-02)

- **Skills belong to the organization**, stored in Postgres, every revision kept, except a skill from a GitHub source, which keeps only its current version since GitHub keeps the history (Less, 2026-12-02).
- **Postgres is the single source of truth** (Less, 2026-12-02): every skill, file contents
  included, lives only there. A box or an agent holds a read-only copy rebuilt from it; a GitHub
  sync, an import and a `.metro` file only write into it; nothing edits a skill anywhere else.
- **A skill can hold files of any kind**, up to 5 MiB each (Less, 2026-12-02): scripts, templates,
  PDFs, images. Admins upload, download and remove them on the page and edit text files there.
- **Only admins create, edit, give and delete skills.** Members read them and see which agents
  have them. (Today any member can edit a box's skills.)
- **A skill is given per agent**, to zero, one or many, like a connector. A new agent has none.
- **Existing skills move automatically.** Each box's own skills and its GitHub source are imported
  into the organization, given to that agent only, then the box copies are removed.
- **Agents did not write skills in this refactor.** Since 2026-12-13 an agent saves its own skills
  with the `skill_save` tool (see Agents save their own skills).
- **An admin changes skills from their own tools too** (2026-12-31): the same tool with their own key, with the
  rights of the Skills page (`docs/SKILLS-OVER-MCP.md`, Admins save with their own key).
- **Metro's own skills (`metro`, `stage`, `memory`) keep shipping with Metro**, read-only on the
  page; those three names are reserved.

## What a skill is

A folder: `SKILL.md` plus any other files of any kind (scripts, templates, references, PDFs,
images), paths 1 to 7 levels below the skill, as the GitHub source allows today (`skillPath` in
`@metro-labs/core/skill-source`).

**Checked at every save, whoever saves (a person, an import, a GitHub sync)**, one function in
core:
- the name matches `SKILL_NAME` and is not reserved; the `SKILL.md` front matter holds only
  `name` (equal to the skill's name), `description`, `argument-hint`,
  `disable-model-invocation` and `user-invocable` (the box GitHub rule, now `checkSkill` in
  `@metro-labs/core/skill-check`);
- no `` !`…` `` shell line anywhere in `SKILL.md`, and no `hooks` or `shell` key;
- limits: 5 MiB per file (`SKILL.md` 256 KiB), 512 files per skill, per agent 32 MiB and 64
  skills in all (refused at give time when an agent would go over), and per organization 24 MiB of
  stored contents, revisions included (Less, 2026-12-02; the plan said 1 GiB; the page shows what is used).

## Data (api.metro.box, one migration)

- `skills`: `id`, `owner`, `name` (unique per owner), `description` (from the front matter,
  plain), `origin` (`page`, `github`, `import`; since 2026-12-13 `import` means made by an agent,
  see Agents save their own skills), `source` (the GitHub source id when `github`),
  `revision` (current number), `created_by`, `created_at`, `updated_at`.
- `skill_files`: `skill` (cascade), `revision`, `path`, `sha256`, `size`, `executable`. One row
  per file per revision; a revision is the set of its rows. Nothing is deleted when a skill
  changes; deleting the skill deletes all.
- `skill_blobs`: `owner`, `sha256`, `body` (sealed), `size`; primary key both. The contents, kept
  once per organization: a file that does not change between revisions, or that two skills share,
  is stored once. A blob no `skill_files` row names any more is deleted with the last skill that
  used it.
- `skill_agents`: `skill` (cascade), `agent` (cascade), `created_by`, `created_at`; primary key
  both. Moving an agent to another organization drops its rows, like `connector_agents`.
- `skill_sources`: an organization's GitHub repositories: `id`, `owner`, `repository`, `ref`,
  `folder`, `token` (sealed), `repository_id`, `commit` (last synced), `status`, `problem`,
  `synced_at`. Its skills are `skills` rows with `origin = 'github'`, read-only on the page.
- **Sealed** with `METRO_CONNECTORS_KEY`, new purpose `metro-skill/v1`, additional data owner and
  sha256 (`sealSecret` in `@metro-labs/connectors/secrets`): scripts can carry keys.

## api.metro.box

- Page routes, bearer, the owner is the signing organization:
  - `GET /api/skills` (member): name, description, origin, revision, update time, agents.
  - `GET /api/skills/<id>` (member): the current files (text as text, other files by name, type
    and size) and the revision list; `GET /api/skills/<id>/revisions/<n>` reads an old one;
    `GET /api/skills/<id>/files/<path>?revision=` downloads one file (member).
  - `POST /api/skills {name, files?}` (admin): a new skill from a `SKILL.md` template or files.
  - `PUT /api/skills/<id> {files, revision}` (admin): a new revision; 409 when `revision` is not
    the current one (two admins editing), 400 with the check that failed. A file is sent as text,
    as base64, or as `{keep: <sha256>}` for one the skill already has, so an edit never uploads
    the unchanged files again; a file over 1 MiB goes first to `PUT /api/skills/<id>/uploads`
    (admin, raw body, answers its sha256).
  - `POST /api/skills/<id>/restore {revision}` (admin), `DELETE /api/skills/<id>` (admin).
  - `PUT /api/skills/<id>/agents {agents}` (admin): who has it; `GET /api/agents/<id>/skills`
    (member): one agent's skills.
  - `GET`, `PUT`, `DELETE /api/skill-sources…`, `POST …/<id>/sync` (admin): the GitHub sources.
    api.metro.box fetches them (today's `GitHubReader`, moved from the daemon to
    `packages/connectors`), every 10 minutes and on Sync now; the token never leaves
    api.metro.box.
- **Shapes** (JSON; times in epoch ms; ids 11-character, `core/ids`):
  - Skill row: `{id, name, description, origin: 'page'|'github'|'import', source: string|null,
    revision, size, updatedAt, updatedBy: string|null, agents: string[]}` (`size` is the current
    revision's bytes, `agents` the agent ids that have it).
  - `GET /api/skills` answers `{skills: SkillRow[], usage: {used, limit}}` (bytes stored by the
    organization, revisions included, and the 24 MiB limit).
  - `GET /api/skills/<id>` answers `{skill: SkillRow, files: SkillFile[], revisions:
    [{revision, createdAt, createdBy, size}]}`, newest revision first; `SkillFile` is `{path,
    size, sha256, executable, type, text: string|null}` (`type` a MIME type guessed from the
    name, `text` the UTF-8 contents for a text file up to 256 KiB, else null).
  - `GET /api/skills/<id>/revisions/<n>` answers `{revision, createdAt, createdBy, files:
    SkillFile[]}`; `GET /api/skills/<id>/files/<path>?revision=<n>` answers the raw bytes with
    their `content-type` (no `revision` means the current one).
  - `POST /api/skills {name, files?}` and `PUT /api/skills/<id> {revision, files}` take `files` as
    `[{path, text} | {path, base64} | {path, keep: <sha256>}]` (plus optional `executable`) and
    answer `{skill: SkillRow}`; `PUT /api/skills/<id>/uploads` (raw body) answers `{sha256,
    size}`; `POST /api/skills/<id>/restore {revision}` answers `{skill}`; `DELETE` answers
    `{ok: true}`; `PUT /api/skills/<id>/agents {agents}` answers `{agents}`;
    `GET /api/agents/<id>/skills` answers `{skills: SkillRow[]}`.
  - Source row: `{id, repository, ref, folder, commit: string|null, status:
    'pending'|'ok'|'error', problem: string|null, syncedAt: number|null, skills: number}` (never
    the token); `GET /api/skill-sources` answers `{sources}`; `POST {repository, ref, folder,
    token}`, `PUT /<id> {ref?, folder?, token?}` and `POST /<id>/sync` answer `{source}`;
    `DELETE /<id>` removes the source and its skills and answers `{ok: true}`.
  - Errors: `{error}` with 400 (a check failed, in plain words), 403 (not an admin), 404, 409
    (stale `revision`, or a name taken), 413 (a file or a limit too large).
- Box routes, signed `MetroAgent` requests (`AgentAuth.accept`, like `POST /api/agents/models`; both gone
  since 2026-12-06, step 4 of `docs/SKILLS-OVER-MCP.md`):
  - `POST /api/agents/skills {have}`: the agent's skill set. `have` is the sha256 of the set the
    box holds; the same set answers `{same: true}`, else the whole set (names, descriptions,
    revisions, files with contents). Never another agent's skill.
  - `POST /api/agents/skills/import {skills, source}`: once per agent, see Moving the existing
    skills.

## Where step 1 differs from this plan (2026-12-02)

- **A sixth table, `skill_revisions`** (skill, revision, size, `created_by`, `created_at`): a revision's
  author, time and size had no home in `skill_files`. `created_by` is null for a GitHub sync.
- **More columns**: `skill_blobs.created_at` (an upload no file names goes after an hour), and on
  `skill_sources` `created_by`, `created_at`, `next_at` and `claimed_until` (the sync loop's schedule
  and its claim, so two api machines never sync one source at once).
- **The tables live in `apps/api`'s schema**, like the chats: only api.metro.box reads them. (Since 2026-12-05 they are in
  `@metro-labs/connectors/db/skill-schema`, because mcp.metro.box serves skills too: `docs/SKILLS-OVER-MCP.md`.)
- **The GitHub reader moved to `@metro-labs/http/github-skills`**, not `packages/connectors`: the
  daemon used it until step 3 and may not import `packages/connectors`. Its limits are options (the
  box kept 512 KiB a file, api.metro.box reads 5 MiB). The front matter check moved to
  `@metro-labs/core/skill-check`, which the one-time import on the box calls too.
- **File paths are relative to the skill** (`SKILL.md`, `scripts/run.sh`), and `{keep: <sha256>}`
  names any content the organization stores, an upload included, so an upload is used by keeping
  its sha256.
- **A skill holds 32 MiB at most** (an agent can hold no more), an organization 10 GitHub sources,
  and a skill's page lists its 200 newest revisions (older ones are still read by number).
- **Members read the GitHub sources** (`GET /api/skill-sources`, never the token); every other
  source route is admin.
- **A skill from GitHub cannot be deleted on the page either** (409): it goes when its folder leaves
  the repository or its source is removed.
- **Saving the same files makes no new revision**, and a restore copies the old revision as the
  newest one.
- **A sync that skips skills** (a failed check, a name another skill holds) is status `ok` with the
  skipped skills in `problem`; a skipped skill keeps its last good revision. `error` means GitHub
  or the save failed, and the skills synced before are kept.

## The box

**Since 2026-12-05 boxes load organization skills from mcp.metro.box instead** (step 3 of
`docs/SKILLS-OVER-MCP.md`): `OrgSkills` is no longer started, nothing below is fetched or staged,
and the runner adds no skill root. On 2026-12-06 (step 4) the code below was deleted, and every
boot removes the folders and files it left (`claude/skills-leftovers.ts`, `docs/rules/BOX-USERS.md`).
What follows is how step 2 worked.

- **`OrgSkills` in the daemon** (`apps/daemon/src/claude/org-skills.ts`, the shape of
  `OrgModels`): at boot, every 60 s and on the page's Sync, while enrolled with the box's owner.
  A failure keeps the skills the box has; only `agent_key_missing` empties them.
- **A new set is staged as a generation** (`SkillGeneration`, `source: null`), the pipeline the
  GitHub skills use today, so the runner loads it without a restart (`SkillsRefresh`,
  `session.reloadSkills()` at a safe moment, rollback on failure).
- **The files sit in a folder Metro owns, readable by the agent, never writable by it**:
  `<metro home>/skills/releases/<id>/` (directories 755, files 644, scripts 755), kept open like
  `.npm-global` by `openMetroHome`. The runner's `additionalDirectories` points at it instead of
  `~/.claude/metro-github`. The handoff files (`pending.json` from the daemon, `status.json`
  from the runner) stay in the agent's home, since the runner writes one of them.
- **`~/.claude/skills` keeps only `metro`, `stage` and `memory`.** Claude Code still loads
  anything an agent writes there; the page no longer manages it. A local skill with the same name
  as an organization skill wins (Claude Code's order) and the page says so (`shadowed`, as today).

## Moving the existing skills (automatic)

**Gone since 2026-12-06** (step 4 of `docs/SKILLS-OVER-MCP.md`): the delivery and the one-time import were deleted on the box and on api.metro.box; the `skill_imports` table stayed, unused, until `0072_drop_skill_imports` dropped it on 2026-12-18. What follows is the record of how they worked.

1. A box on the new version sends its own skills (every folder in `~/.claude/skills` but the
   three of Metro, all files within the limits) and its GitHub source (repository, ref, folder,
   token) once, to `POST /api/agents/skills/import`. A marker in Metro's folder
   (`skills-imported.json`) keeps it from sending twice.
2. api.metro.box saves them with `origin = 'import'` and gives them to that agent only. A name the
   organization already has: the same files reuse that skill (given to this agent too), other
   files get the name `<name>-<agent slug>`. A skill that fails the checks is not imported; the
   answer says which, and the page shows it on that agent.
3. Once the box has loaded the organization set that holds them, it removes the imported folders
   from `~/.claude/skills` (as the agent) and drops its GitHub source (`github-skills.json` and
   `~/.claude/metro-github`). Nothing is removed before the replacement is loaded.

## Step 2 contract (2026-12-02)

**Gone since 2026-12-06** (step 4 of `docs/SKILLS-OVER-MCP.md`): the delivery and the one-time import were deleted on the box and on api.metro.box; the `skill_imports` table stayed, unused, until `0072_drop_skill_imports` dropped it on 2026-12-18. What follows is the record of how they worked.

- **`POST /api/agents/skills {have}`** (signed, `MetroAgent`): `have` is the box's set hash or
  null. Answers `{same: true}` when it equals the agent's current set, else `{set, skills:
  [{name, description, revision, files: [{path, sha256, size, executable, base64}]}]}`. `set` is
  the SHA-256 (hex) of the JSON of `[[name, revision, [[path, sha256, executable], ...by path]],
  ...by name]`. Only the skills given to the agent the key belongs to, only while that key is
  bound to the agent's current organization; an agent without a server gets 409.
- **`POST /api/agents/skills/import {skills, source}`** (signed): `skills` is `[{name, files:
  [{path, base64, executable}]}]`, `source` is `{repository, ref, folder, token}` or null.
  Answers `{imported: [{name, as, id}], refused: [{name, reason}], source: {id, status, problem}
  | null}`. **Once per agent**: the first answer is kept (`skill_imports`, the agent as primary
  key, the answer as JSON) and a repeated call answers it again and saves nothing. The source is
  created, synced during the request (90 s at most) and its skills are given to that agent; a
  sync that fails keeps the source with its problem and gives nothing.
- **The box**:
  - Releases are named by their set hash: `<metro home>/skills/releases/<set>/<name>/…`, written
    by the daemon as `metro` (directories 755, files 644, executables 755). The runner's root
    for them is `~/.claude/metro-skills` (agent-owned: the handoff `pending.json`, the runner's
    `status.json`, the `visible-<hash>` folder of links and the `.claude/skills` link the runner
    switches), next to `~/.claude/metro-github`, which stays in `additionalDirectories` only
    while the box still has its own GitHub source. The current and the previous release are
    kept, older ones removed once the runner reports the current one loaded.
  - `GET /api/claude/skills` gains `org: {set, skills, loadedAt, problem, imported}` (null
    before this version); `POST /api/claude/skills/sync` (admin) syncs now.
  - The import runs once the box is enrolled and has loaded its first organization set; it
    removes the imported folders and, when the source answered `ok`, its own GitHub source only
    after the set that holds them is loaded. `skills-imported.json` in Metro's folder holds the
    answer.
- **The page** gates all of this on `ORG_SKILLS_SINCE = '0.1.0-beta.346'`.

## What step 2 built, and where it differs from the contract (2026-12-02)

**Gone since 2026-12-06** (step 4 of `docs/SKILLS-OVER-MCP.md`): the delivery and the one-time import were deleted on the box and on api.metro.box; the `skill_imports` table stayed, unused, until `0072_drop_skill_imports` dropped it on 2026-12-18. What follows is the record of how they worked.

Built: `POST /api/agents/skills` and `POST /api/agents/skills/import` (`apps/api/src/skills/agent-api.ts`,
`deliver.ts`, `import.ts`, `import-source.ts`, migration `0039_skill_imports`), the box's `OrgSkills`
(`apps/daemon/src/claude/org-skills.ts`, `org-skills-release.ts`), the one-time import
(`skills-import.ts`, `local-skills.ts`) and the runner's second skill root (`packages/sdk-runner/src/skill-roots.ts`).
The set hash is `skillSetHash` in `@metro-labs/core/skill-source` (names and paths sorted by code unit), so
both sides compute it the same way.

- **An agent without a server gets 409 only on the import.** On `POST /api/agents/skills` it cannot sign at
  all: enrollment refuses such an agent, and the key lookup only knows keys of agents with a server, so the
  answer is 401 `agent_key_missing` like any unknown key.
- **The source in the import answer is `{id: string | null, status, problem}`**: `id` is null when no source
  could be added (a malformed one, or 10 sources already). A source the organization already has (same
  repository, ref and folder) is reused, synced and its skills given to this agent, so two boxes of one
  organization never make two sources whose skills clash. When the sync is `ok` but some of its skills cannot
  be given (the agent's 64 skills or 32 MiB), the answer says `error` with their names, so the box keeps its
  own GitHub source.
- **Same-name rule**: the same files (path, SHA-256, executable) reuse that skill at every candidate name, so a
  repeated or concurrent import never makes a second copy; other files take `<name>-<agent slug>`, then
  `-2`, `-3` (20 tries), cut to 64 characters. The renamed `SKILL.md` gets its `name:` line rewritten
  (`withSkillName` in `@metro-labs/core/skill-check`), since the check wants the front matter name to be the
  skill's. An agent with no slug uses its id in lowercase letters and digits.
- **Who made it**: an imported skill, its `skill_agents` row and a source the import created name the agent id
  in `created_by`; the revision's `created_by` is null, as for a GitHub sync.
- **`<metro home>`** is the metro user's home (`/var/lib/metro`), so releases live in
  `/var/lib/metro/skills/releases/<set>/`; `METRO_SKILLS_DIR` moves it, and a box without an agent user (macOS
  dev) uses `~/.metro/skills`. The box keeps its current set in `<agents dir>/org-skills.json` (0600: the
  manifest, the revisions and the previous set), so a restart asks with the right `have`. A release whose
  folder is gone is asked for again with `have: null`.
- **The runner's links sit in `~/.claude/metro-skills/releases/<set>/visible-<hash>/`** (agent-owned, absolute
  links into Metro's release), so `.claude/skills` keeps the GitHub link format and the runner's own pruning
  removes old link folders. `pending.json` is a `SkillGeneration` with `source: null`, `release` (the absolute
  release folder, checked to end in `/releases/<id>`) and the organization limits (5 MiB a file, 64 skills,
  32 MiB, a 16 MiB manifest).
- **`replaces`** in `pending.json` lists the imported skills whose box folder is not removed yet. The runner does
  not hide those behind the local folder of the same name, so the organization copy is loaded beside it (the
  local one wins while it exists) and removing the folder leaves no gap. The box removes a folder only when the
  runner reports the set loaded, that set was read after the import answer, it holds the skill under its new
  name, not hidden, and the folder still holds exactly the files of that organization copy (`SKILL.md` renamed
  for a renamed skill). A folder that changed after the move is kept, so an edit is never lost; a skill an admin
  took away before that stays pending and its folder stays.
- **The box refuses some skills itself** and never sends them: a folder that fails `checkSkill`, holds something
  that is not a file or a folder, or does not fit the agent's 64 skills and 32 MiB. They are added to `refused`
  in `skills-imported.json` and stay in `~/.claude/skills`. Folders whose name starts with a dot are skipped.
- **Dropping the box GitHub source** runs in two steps, each derived again after a restart: once the set holding
  the source's skills is loaded, the box source is removed as Remove does today (an empty generation offered
  to `~/.claude/metro-github`); once the runner reports that empty generation loaded, `github-skills.json` and
  `~/.claude/metro-github` are deleted. A box that has another GitHub source by then keeps it.
- `POST /api/claude/skills/sync` answers `{org}`; `GET /api/claude/skills` adds `org: {set, skills: [{name,
  description, revision}], loadedAt, problem, imported}`, `imported` being the import answer (with the box's
  own refusals) or null.

## What step 3 removed (2026-12-02)

Every box ran beta.347 and no box had its own GitHub source left (Andy's was the last, removed the same
day), so the box-side skills paths went:

- **The box GitHub source and its sync**: `claude/github-skills.ts`, `github-api.ts`, `github-validate.ts`,
  the `/api/claude/skill-source` route (and its `ADMIN_ONLY` entry), the GitHub rows (`github:<name>`,
  `managed`) and `skillSource` in `GET /api/claude/skills`, and the source part of the one-time import
  (`deps.github`, `dropSource`, `source` in `skills-imported.json` and in the answer the page reads).
  The import still sends `source: null`, and a marker an earlier version wrote with a `source` is read
  past it; a marker this version rewrites has no `source` (a beta.346 or beta.347 daemon would read it as
  unreadable and only skip the import, which every box already did).
- **The box skill editor**: `GET`, `PUT`, `DELETE /api/claude/skills/<id>` and `POST /api/claude/skills`
  (all 404 now) with `readClaudeSkill`, `writeClaudeSkill`, `createClaudeSkill` and `deleteClaudeSkill`.
  `GET /api/claude/skills` (the box's own folders, Metro's three among them, and `org`) and
  `POST /api/claude/skills/sync` stay. The one-time import of `~/.claude/skills` stays: it still removes
  the moved folders once their organization copy is loaded, and imports the folders of a box enrolled
  later.
- **Boot cleanup** (`removeGitHubSkillsLeftovers` in `claude/github-leftovers.ts`, at every boot next to the
  other leftovers, never fatal, every error a warning, one info line with the count): Metro's
  `github-skills.json` (it held the GitHub token) and its `.tmp-<pid>` file, regular files only (`lstat`; a
  symlink or folder with that name is left alone with a warning), and the agent's `~/.claude/metro-github`,
  removed as the agent (`removeHome`), skipped while the agent user is expected but missing.
- **The runner**: `skillDirectories` holds only `~/.claude/metro-skills`; `SkillRoots` and `SkillsHandle`
  are gone and `metro agent` runs one `SkillsRefresh` (same safe moment, rollback and retry). A pending set
  without a `release` is refused and keeps what is loaded; the GitHub release layout under the root
  (`releases/<id>/skills`, `manifest.json`, relative `../skills/<name>` links, keeping the previous
  release) is gone. `skillSourceRoot` left `@metro-labs/core/skill-source`; `skillGeneration` still reads
  `source` (always `null` in `pending.json`, which a runner from before this version needs).
- **The page and client**: the box Skills page, the skill editor (`SkillPage.tsx`), the box GitHub sync
  (`GitHubSkills.tsx`, `GitHubSourcePage.tsx`), `ORG_SKILLS_SINCE` and its older-box branches
  (`usesOrgSkills`, `skillHomeOf`, `OLD_BOX_LINE`), the client's `api/skill-source.ts`,
  `api/github-skill.ts`, `fetchClaudeSkill`, `saveClaudeSkill`, `createClaudeSkill`, `deleteClaudeSkill`,
  the `skill` and `skills-github` route kinds, the "GitHub source not moved" row, and the `.metro`
  export and import of box skills (`SkillHome` is now `{agent, admin}`, always the organization).
  `#/<agent>/skill/<id>` and `#/<agent>/skills/github` still open `#/<agent>/skills`, and Standing rules
  in the agent's setup links there.

## Copying skills to another organization (2026-12-04)

Asked for when Tony moved from Snapshot Labs to Stage Labs: its 21 skills had to follow before Snapshot
Labs was deleted (Less: "Build a copy ... like connectors have, all at once").

- **`POST /api/skills/copy {organization, skills}`** (`apps/api/src/skills/copy.ts`): an admin of both
  organizations, checked like the connector copy (`organization-copy.ts`), copies 1 to 200 skills at once.
  Each skill's current revision becomes a new skill of the other organization with the same name and every
  file, sealed again for it on api.metro.box (contents never go through the page). It answers per skill:
  `copied: [{id, name, copy}]`, `skipped: [{id, name, reason}]`.
- **Not copied**: the agents that have it, its past revisions (the copy starts at revision 1), and its GitHub
  source. **A skill from a GitHub source becomes a plain skill** (`origin: 'page'`) that admins edit on
  metro.box; the source itself is not copied, so add it again in the other organization to keep syncing.
- **Nothing is overwritten**: a name the other organization already has is skipped with its reason, and so
  is a skill that fails today's checks; one skip never stops the others.
- **The other organization's 24 MiB holds**: contents it already stores are not counted again, and a copy
  that would not fit is refused whole before anything is written (413).
- **The page**: on Skills, Copy to another organization (only for an admin who is admin of another
  organization) opens the focus page `#/<org>/skills/copy`: the destination, every skill switched on by
  default, then Copy; the result says how many were copied and why the others were not.

## The page

- **A Skills section in the rail**, after Connectors: the organization's skills, New skill, and the
  GitHub sources. A skill's page: `SKILL.md` and its other files (edit text files, upload any file,
  download, remove),
  Agents (switches, like a connector's), Revisions (read one, Restore), Delete. Members see it read
  only.
- **An agent's Memory tab, Skills**: its skills from the organization (each links to the skill),
  the server's sync state and Metro's three, read only. The box's own skill editor and GitHub
  source went in step 3.
- **`.metro` files**: export writes the agent's skills; import (admin) creates organization skills
  given to that agent, under the same checks.

## Steps

1. **Data and page**: migration, routes, checks, the GitHub source on api.metro.box, the Skills
   section. Boxes are not touched; nothing reaches them yet.
2. **Delivery and import** (a box release): `OrgSkills`, the Metro-owned folder, the runner's
   new directory, the one-time import and the removal of the box copies. Built on 2026-12-02 (see What
   step 2 built); the page is built separately against the same contract. Replaced by mcp.metro.box's
   `skill` tool on 2026-12-05 and deleted on 2026-12-06 (steps 3 and 4 of `docs/SKILLS-OVER-MCP.md`).
3. **Cleanup**, once every box runs step 2: the box's skills API (`/api/claude/skills…`,
   `/api/claude/skill-source`), the box's GitHub sync, the agent page's skill editor, the
   `metro-github` folder logic. Done on 2026-12-02, see What step 3 removed.
   **Not before every box's GitHub source moved** (2026-12-02): when the organization's first sync of
   a box's source fails, the box keeps syncing it itself, and the one-time move is not tried again.
   Anderra's `anderra-mgmt/agent` (from Andy) is such a source: GitHub refused api.metro.box but
   still answers Andy's box. A source's problem and the agent's Skills tab now carry GitHub's own
   status and reason (an IP allow list reads apart from a dead token). Once the organization's copy
   syncs, an admin gives its skills to the agent, and only then may step 3 remove the box sync.
   Andy's box source was removed on 2026-12-02, the last one, with every box on beta.347.

## Agents save their own skills (2026-12-13)

Less asked for it on 2026-12-13: an agent asked in a session to make or change a skill wrote it into
`~/.claude/skills` on its server, which nothing reads since Claude Code's own skills went off
(2026-12-05, `docs/SKILLS-OVER-MCP.md`), so the skill was missing from its other sessions and from
the "/" list of metro.box chats.

**Decisions (Less, 2026-12-13):**

1. **A save takes effect at once, whoever asked the agent.** There is no approval step.
2. **An agent makes new skills, given to itself only, and changes only the skills it made.** Skills a
   person made on the page (or copied from another organization), skills from a GitHub source,
   other agents' skills and Metro's reserved names (`metro`, `stage`, `memory`) are refused with a
   sentence saying why.
3. **The checks and limits are a page save's**: `checkSkill` (`@metro-labs/core/skill-check`), the
   file, skill, agent and organization limits, every revision kept, contents sealed the same way.

**What was built:**

- **The tool**: `skill_save` on mcp.metro.box (`docs/SKILLS-OVER-MCP.md`, Saving a skill), marked
  `box.metro/forward`, so every box forwards it with no box release. `{name, files: [{path, text}],
  remove?}`: text files only; on a change, the files listed are written, the files not listed are
  kept and the paths in `remove` are dropped.
- **Who made it** is recorded like the one-time import from a box: the skill has `origin = 'import'`
  and the agent id in `created_by`, its `skill_agents` row names the agent in `created_by`, and each
  revision's `created_by` is null, as for a GitHub sync. So `import` now means made by an agent, moved
  from its box or saved with `skill_save`, and an agent may change exactly the skills whose origin is
  `import` and whose `created_by` is its own id, while they are still given to it (a skill an admin took
  away from it is refused). A skill its box moved in on 2026-12-02 is therefore its own too. No
  migration: the `origin` check already allowed `import`. The page still labels these rows "Moved from
  an agent".
- **Given to that agent only**: a new skill gets one `skill_agents` row, the agent's, within the
  agent's 64 skills and 32 MiB. Like any new item it starts allowed for admins only
  (`docs/ROLES-AND-ACCESS.md`, decision 3), so in a metro.box chat a member who is not an admin sees it
  in "/" and may use it once an admin allows it. An admin edits, gives, takes away or deletes it on the
  page like any skill.
- **One copy of the write code**: what a page save and an agent save share moved from `apps/api` to
  `@metro-labs/connectors`: `skill-save` (the draft, the checks, the limits, the revision) and
  `db/skill-writes` (the lock, blobs, skill and revision rows, agent loads, `giveSkill`). The page's
  behaviour did not change. The rules of an agent save are `apps/mcp/src/own-skills.ts`.
- **The box**: after a forwarded `skill_save` that worked, the daemon reads mcp.metro.box's tool list
  again before it answers, so the `skill` tool's description names the new skill in every live
  session at once (`notifications/tools/list_changed`). A box from before this release forwards the
  tool too (the forward mark) and sees the new skill within 5 minutes. The chat's "/" list reads
  api.metro.box (`GET /api/agents/<id>/skills`, read again when the menu opens and its copy is older
  than a minute, `SKILLS_STALE_MS`), so it needs nothing.

## Not covered here

- Skills on computers and the agent host (`docs/HOSTED-AGENTS.md`).
- Editing a binary file in the page (it is replaced by uploading a new one).
- Storing contents anywhere but Postgres.
