# Roles and access (plan, 2026-12-08)

An admin creates roles, puts members in them, and allows each connector, skill, memory collection
and the gateway for chosen roles or members. What a member is allowed decides three things: what
they see on metro.box, what an agent does for them in a chat on metro.box, and what they reach from
their own tools (Claude Code, claude.ai, Cursor, ChatGPT) when they sign in to Metro as themselves.
Admins are allowed everything, always. Only admins change roles and grants. The plan ships in five
steps; only the last needs a box release.

## What Less asked (2026-12-08)

"I want the ability to create roles, add members in roles. And have the ability to allow a skill,
memory, gateway, connector for specific role(s) or member(s). Only admin can edit permissions.
Admins should have access to all by default."

## Decisions (Less, 2026-12-08)

1. **A grant decides three things**: what the member sees on metro.box, what an agent does for them
   in a web chat, and their own access from their tools.
2. **Existing items start allowed for Everyone**, a built-in role holding every member, so nothing
   changes on deploy. Admins then narrow item by item.
3. **A new connector, skill or memory collection starts allowed for admins only.** The admin picks
   roles or members (or Everyone) on its page.
4. **The gateway is one switch**: allowed people use the organization's models from their own tools
   and pick a model in a chat; others still chat with the agent on its usual model, with no gateway
   key and no model choice.
5. **A member's own Ask is approved by that member** (admins can answer too), like Claude Code's own
   permission prompt.

## What this starts from (read in the code, 2026-12-08)

- **Two roles only**: `memberships.role` is `admin` or `member` (`apps/api/src/db/schema.ts`). The
  access token carries `role` and lives 10 minutes, so a change shows at the next refresh. There is
  no shared admin check on api.metro.box: each module tests `session.role !== 'admin'` itself.
- **Members see everything**: every member read answers every item of the organization. Connectors
  (list, one, tools, activity), skills (list, one, files, usage, an agent's skills), memory (every
  collection and note, an agent's memory, usage) and the Gateway reads (`GET /api/models…`) have no
  per-item filter. Writes are admin-only (an agent's rename and picture, and removing a box's row,
  are open to members, which this plan does not change).
- **Items are given to agents only**: `connector_agents` (a policy per assignment, the stricter of
  it and the connector's own wins), `skill_agents` (on or off), `memory_store_agents` (a policy),
  `model_routes` (one route per agent, else the organization's default). The page's Agents section
  of each item (`ConnectorAgents`, `SkillAgents`, `StoreAgents`, the Default route's Agents) is the
  model for a People section.
- **mcp.metro.box and gateway.metro.box only know agents**: every identity is an agent's (its box
  MCP token or an access key of an agent). `mcp_approvals.agent`, `agent_tokens.agent` and
  `memory_reads.agent` are NOT NULL with a foreign key; `mcp_calls.agent`, `model_calls.agent`,
  `skill_uses.agent` and `push_outbox.agent` are NOT NULL without one. `memory_revisions` already
  records a person (`kind` `person`, `created_by`).
- **Sign in with Metro is for admins and agents**: only an admin may allow a sign-in, and it always
  becomes an access key of the agent the admin picks (scopes `connectors`, `memory`; never
  `gateway`).
- **Chats already tell mcp.metro.box who asks**: for a chat's `tool_call` the daemon adds
  `_meta['box.metro/chat'].users` (the people whose messages the turn answers,
  `apps/daemon/src/mcp/tool-dispatch.ts`), which mcp.metro.box reads only for a box identity and
  uses only to pick who gets the phone notification. `tool_search`, `skill`, `memory` and the
  gateway relay carry no asker. Any member may chat with any agent that has a server.

## Words

- **Role**: a named group of members of one organization, made by an admin. A member is in zero,
  one or many roles.
- **Everyone**: a built-in role of every organization that holds every member. It cannot be renamed,
  deleted, or given members by hand.
- **Admin**: the membership role, as today. An admin is allowed every item, always, without a grant.
- **Item**: a connector, a skill, a memory collection (an agent's own included), or the gateway.
- **Grant**: one item allowed for one role or one member. A connector or a memory collection grant
  carries a policy (Read, Write, Delete with Allow, Ask, Block, the words agents use); a skill or
  gateway grant is on or off.

## The rules

- **A member is allowed an item** when it is granted to Everyone, to a role they are in, or to them.
- **An item can be turned off for one member** (2026-12-31, `item_blocks`): off wins over Everyone, their
  roles and their own grant, on every service. An admin sets it on the member's page. Admins are never
  turned off.
- **Several grants of one item**: per group (Read, Write, Delete, and a tool's own rule), the most
  open wins (Allow, then Ask, then Block). Then the item's own organization rule applies as for
  agents: the stricter wins.
- **Only admins** create, rename and delete roles, add and remove their members, and change grants.
  A member sees the names of the roles they are in on the members list; an item's People section
  shows to admins only.
- **A role deleted** takes its grants with it; **a member removed** from the organization loses
  their roles, their own grants and their own keys at once.
- **Agents are items too since 2026-12-30** (see Agents at the end; until then every member saw every
  agent).
- **An agent moved to another organization**: its own collection moves (as today) and loses its
  grants, so the new organization's admins only have it until they share it.
- **An item a member is not allowed is a 404** on every route, the same answer as an item that does
  not exist.

## Data (api.metro.box migrates)

- `roles`: `role_` and a ULID (the account ids rule, `db/account-ids.ts`), `owner` (cascades with
  the organization), `name` (1 to 64 characters, unique per organization without case), `builtin`
  (`everyone` or null; one Everyone per organization), `created_by`, `created_at`, `updated_at`.
- `role_members`: `role` (cascades), `membership` (cascades with `memberships`), `added_by`,
  `added_at`; primary key `(role, membership)`. Everyone has no rows.
- `item_grants`: `id`, `owner` (cascades), exactly one of `connector`, `skill`, `store` (each a
  foreign key that cascades with its item) or `gateway` (true), exactly one of `role` (cascades)
  or `member` (a membership, cascades), `policy` (JSON text, connectors and collections only),
  `created_by`, `created_at`. Check constraints hold the two "exactly one" rules; partial unique
  indexes allow one grant per item and subject.
- **Backfill** (decision 2): an Everyone role for every organization, and a grant to Everyone with
  policy `{}` (allow) for every connector, skill and memory collection, and for the gateway. A new
  organization gets its Everyone role in the transaction that creates it, and no grant.
- **People in the logs** (step 3, a migration alone, because mcp.metro.box and gateway.metro.box run
  no migration and must not name a column before it exists): `agent` becomes nullable on
  `mcp_approvals`, `mcp_calls`, `model_calls`, `skill_uses` and `push_outbox`, each gains
  `user_id` (no foreign key, like `agent` on the logs), and a check keeps exactly one of the two
  (`push_outbox`: at least one). The pending index of `mcp_approvals` names both.
- `member_tokens`: a member's own keys: `id`, `owner`, `membership` (cascades, so a removed member's
  keys go), `label`, `token_hash` (SHA-256, unique), `scopes` (`connectors`, `memory`, `gateway`),
  `created_at`, `last_used_at`, `revoked_at`; 10 live keys per member. Same `mcp_` shape as
  `MCP_TOKEN_RE`.
- **Organization deletion**: every new table cascades from `organizations`.

## Step 1: roles and grants, editing only

Nothing is enforced yet, so nothing changes for anyone; admins can set things up first.

- **api.metro.box**: `GET /api/roles` (members), `POST /api/roles {name}`, `PATCH /api/roles/<id>
  {name}`, `DELETE /api/roles/<id>`, `PUT` and `DELETE /api/roles/<id>/members/<membership>`
  (admins). One route family for every item: `GET /api/grants/<connector|skill|memory>/<id>` and
  `GET /api/grants/gateway`, `PUT` and `DELETE …/<subject>` (admins, reads included; a subject is a
  role id or a membership id). One `admin` check in `roles/roles.ts` for these routes.
- **The page**:
  - Organization gets **Roles** next to the members: the roles with their member count, New role,
    a role's page listing its members with Add and Remove, Rename and Delete (a typed confirm that
    names the grants that go). A member row shows its roles.
  - Each connector, skill, memory collection and the Gateway page get a **People** section under
    Agents (admins only), built like the Agents section: Everyone first, then roles, then members,
    each with the Read and Write controls of the item's Agents rows (Read, Write and Delete for
    collections), a row menu with Remove (the only control on a skill or the gateway), and Without
    access with Add. Until step 2 the section said its sharing was not applied yet.
  - A new item's create flow ends on its page with Admins only and the People section open.

## Step 2: what a member sees

- **Every member read is filtered** on api.metro.box: connectors (list, one, tools, activity and its
  stats, whose rows and counts on other connectors are dropped), skills (list, one, files,
  revisions, usage, an agent's skills), memory (collections, notes, versions, usage, an agent's own
  memory, Most read), and the Gateway (`GET /api/models…`: a member without the gateway grant gets a
  403 with one sentence, and the page says "The gateway is not shared with you. An admin can allow
  it.").
- **Agent pages follow**: an agent's Connectors tab lists only connectors the member is allowed, its
  Memory tab shows its own notes only with a grant on its own collection, its Skills only allowed
  skills, its Gateway card only with the gateway grant.
- **Approvals of an agent without a server** (on api.metro.box) show only to members allowed the
  connector or collection, and to admins. A box's approvals follow in step 5 (the box holds them).
- **The page**: hidden items are simply absent; an empty list says one sentence ("Nothing is shared
  with you here yet. An admin can share it."), never an error.

## Step 3: people in the logs

The migration of People in the logs and `member_tokens`, alone, before any code names them.

## Step 4: a member's own access

- **Their own keys**: a new **Your access** page (from the account menu) lists the member's keys, makes
  one (label, then Connectors, Memory and, only with the gateway grant, Gateway), shows it once with
  the Claude Code command and the Anthropic SDK snippet, and revokes. Admins see and revoke any
  member's keys from the member's row.
- **Sign in with Metro as yourself**: the consent page (`AppConnectPage.tsx`) offers **Yourself** to
  every member, first and chosen by default, and an agent to admins, as today. Allowing for yourself
  needs no admin and makes a member key (`connectors` and `memory`; `gateway`, alone, only for
  an app that asked for it, since 2026-12-28, `docs/MCP-SERVER.md`, AI models only).
- **mcp.metro.box** accepts a member key: the identity is `{owner, membership, user, tokenId,
  scopes}`, its grants read from Postgres on every call.
  - `tool_search`, `tool_call` and `list_connectors` cover the connectors the member is allowed,
    with their merged policy and the connector's own rule.
  - `skill` and `skill_file` cover allowed skills.
  - `memory` shows allowed collections at `/memories/collections/<slug>/` (a member has no own
    memory; `/memories` lists the collections). Writes record `kind` `person` and the user.
  - **Ask** waits on metro.box at `#/<org>/access/approvals/<id>` (`access` becomes a reserved
    segment, like `activity`), answered by that member or an admin (decision 5); the member's phone
    gets the notification.
  - Calls log `user_id` in `mcp_calls`; the Activity feed names the person with "own access".
- **gateway.metro.box** accepts a member key with the gateway scope while the member still has the
  gateway grant (checked on every request; an admin always has it), runs the organization's default
  route as model `metro` or `metro-workers`, and logs `user_id` in `model_calls`.

## Step 5: what an agent does in a member's chat

- **mcp.metro.box applies the askers' grants** to a box identity whose call names chat askers: an
  item is usable only when every asker of the turn is allowed it (an admin asker restricts nothing),
  and the policy is the strictest of the askers', then the agent's assignment, then the item's own
  rule. A call from the agent's own session (no askers) is unchanged.
- **Today's boxes already send askers on `tool_call`**, so connector calls are guarded from the
  server deploy on. **One box release** sends them on `tool_search`, `skill`, `skill_file` and
  `memory`, and on the gateway relay for a chat (`x-metro-chat-users`), so a member without the
  gateway grant cannot pick a model; it also takes each mcp.metro.box approval's audience from the
  server (askers in a chat, else the members allowed the item), and checks that a chat's permission
  prompt is answered by its asker (today anyone with a ticket for the chat can answer it).
- **The agent's own memory in a chat**: the agent keeps reading its own memory in every chat (it is
  what the agent knows). The grant on its own collection decides who reads the notes on the page
  and from their own tools, not what the agent may say. The page says so on that collection's
  People section.

## Security

- **A grant in a chat is a guard, not a sandbox.** The chat runs as the agent, which holds the
  agent's whole access (its key is in the session's environment). Grants keep a working agent within
  what the asker may use; only an agent's own assignments bound what a compromised agent can reach.
  The page says this where it matters.
- **404 for anything not allowed**, on every read, so a member cannot learn that an item exists.
- **Grants are read from Postgres on every call** by mcp.metro.box and gateway.metro.box, never from
  a cache that could serve a removed grant. A removed member's keys stop at once.
- **Admin checks** go through one shared `requireAdmin` on api.metro.box for every new route.
- **Member keys** are stored as SHA-256 only and shown once, like access keys.

## Steps

1. **Roles and grants, editing only** (api with its migration, page). Nothing is enforced.
2. **What a member sees** (api, page).
3. **People in the logs** (api migration only).
4. **A member's own access** (api, mcp, gateway, page).
5. **What an agent does in a member's chat** (mcp and gateway first, then one box release).

Each step ships alone and changes nothing for admins.

## What step 1 built, and where it differs (2026-12-08)

- **Migration `0051_roles_and_grants`** (journal `when` 1797350400000): `roles`, `role_members` and
  `item_grants` as in Data, with the Everyone role of every organization (id `role_` and 26
  characters of an md5, valid ULID characters) and a grant to Everyone for every existing
  connector, skill and collection of an organization (policy `{}`; a connector whose owner is no
  organization gets none) and for the gateway. The tables live in `@metro-labs/connectors/db/role-schema`
  so mcp.metro.box can read them later; writes are in `apps/api/src/db/roles.ts` and `grants.ts`.
- **Everyone is made at the first read** of `GET /api/roles` when an organization has none (a new
  organization), never at its creation.
- **Routes**: see Step 1 and `docs/rules/HTTP-API.md`. Every member reads the roles; the grants,
  reads included, are admin-only.
- **An agent moved to another organization** drops every grant on its own collection
  (`moveOwnCollection`), as The rules say.
- **The page**: Roles under Members on Organization (Everyone first, "Every member, always"), a
  role's page at `#/<org>/organization/roles/<id>` (kind `org-role`), each member's roles on the
  members list, and the People section on a connector's Agents tab, a skill's page, a collection's
  page and the Gateway's Default route. Without access leaves out members who already have the
  item through Everyone or a role, so a member cannot yet get more than Everyone has. The operator's
  delete page names Roles and Sharing settings.
- **Tests**: `apps/api/test/roles.test.ts`, `roles-migration.test.ts`, the deletion guard and
  fixture, the collection move, the client's `roles.test.ts`, the app's `people.test.ts`,
  `people-section.test.ts` and route tests.

## What step 2 built, and where it differs (2026-12-09)

- **One access read per request** (`apps/api/src/roles/access.ts`): `accessOf(db, session)` answers
  `{admin, connectors, skills, stores, gateway}` from one query over `item_grants` (Everyone through
  `roles.builtin`, a role through `role_members`, a member through `item_grants.member`, both by the
  caller's membership in the token's organization). An admin gets everything with no query. Nothing
  is cached. Everyone's grants count for any signed-in member of the organization; a role or a
  direct grant needs the membership row, so a removed member's 10-minute token keeps only what
  Everyone has.
- **Connectors** (`connectors/api.ts`): the list keeps the allowed ones, one connector and its tools
  answer 404 otherwise. The activity feed and its stats count only calls whose connector is
  allowed (`connectors` in `CallFilter` and `StatsScope`), so rows, totals, the chart, the
  breakdown and Other agree. **Where it differs**: for a member that also drops the calls that named
  no connector of the agent (`connector` null, the "unknown key" rows) and the calls of a deleted
  connector; an admin still sees them.
- **Skills** (`skills/read.ts`, `usage.ts`, `sources.ts`): list, one skill, a revision, a file, one
  skill's usage and an agent's skills follow the grants (404 otherwise). Usage counts only allowed
  skills and Metro's own `stage` and `memory` (never an item) in the total, the days and By agent;
  a deleted skill's uses count for admins only. A member gets `usage: null` on `GET /api/skills`
  (the organization's storage counts every skill), and a GitHub source's skill count holds only
  allowed skills.
- **Memory** (`memory/model.ts`, `stores.ts`, `org-usage.ts`): a collection, its notes and versions,
  an agent's memory and its usage answer 404 without a grant on that collection (`no such store`;
  an agent's own collection is its id). The collections list keeps the allowed ones. The
  organization usage counts reads, writes, notes and bytes of allowed collections only, lists an
  agent only when its own collection is allowed, and ranks Most read among them. A new agent's own
  collection has no grant (decision 3), so members see its memory only once an admin shares it.
- **Gateway** (`models/api.ts`): every `GET /api/models…` read answers 403 `The gateway is not
  shared with you. An admin can allow it.` to a member without the gateway grant.
- **Approvals of an agent without a server** (`agents/remote.ts`): a member lists and answers only
  those of an allowed connector or collection; another id is 404, as when none waits.
- **The page**: the People note is "Admins always have it." again. Every Gateway page (the
  section, Default route, an account, Usage, an agent's Gateway page and the Gateway tab of an
  agent without a server) shows one block, "The gateway is not shared with you" and "An admin can
  allow it.", on that 403 (`lib/not-shared.ts`, `people/NotShared.tsx`); Home's Gateway card hides
  as on any failed read. A member's empty Connectors, Skills and Memory collections lists, an
  agent's Connectors tab, and the empty Skills and Collections groups of an agent say "Nothing is
  shared with you here yet. An admin can share it." with no action; admins keep their empty
  states. An agent's Memory tab for a member who gets the 404 says the same (the client reads a
  member's 404 as `hidden`, `NOT_SHARED`) and still lists the collections of that agent shared with
  them.
- **Still visible to a member, to close later**: a box's approvals and its relayed mcp.metro.box
  approvals (step 5); the agent's model route read from its box (`GET /api/model` on the daemon:
  Home's Model fact and the chat's model picker, which also lists the box's connections); phone
  notifications for a new approval of any connector (`push_outbox` goes to every member with a
  device); chats, whose agent still uses every item it has (step 5); the names of connectors and
  collections inside an agent's own text in chat.
- **Tests**: `apps/api/test/access-connectors.test.ts`, `access-skills.test.ts`,
  `access-memory.test.ts`, `access-gateway.test.ts` (fixture `access-fixture.ts`); older tests that
  read as a member share their items with Everyone first, as 0051 did (`everyone-fixture.ts`).

## What step 3 built (2026-12-09)

- **Migration `0052_people_in_logs`** (journal `when` 1797436800000), alone, as planned: `agent`
  becomes nullable and `user_id` is added on `mcp_approvals`, `mcp_calls`, `model_calls`,
  `skill_uses` and `push_outbox`. A check keeps exactly one of the two (at least one on
  `push_outbox`); on the three log tables it is `NOT VALID`, so no existing row is scanned. The
  pending index of `mcp_approvals` and the unique index of `push_outbox` name both columns
  (`coalesce`), and both inserts use a plain `ON CONFLICT DO NOTHING`, so the running code keeps
  working.
- **Also here, for step 4**: `oauth_grants.membership` (cascades with the membership) and an
  approved check that takes an agent or a membership, never both; and `member_tokens`
  (`@metro-labs/connectors/db/schema`, cascades with the organization and the membership; scopes
  `connectors`, `gateway`, `memory`).
- **No code names the new columns yet**: the drizzle definitions of the five log tables and
  `oauth_grants` change in step 4, once this migration is live, so mcp.metro.box and
  gateway.metro.box never write a column before it exists.

## What step 4 built (server), and where it differs (2026-12-09)

- **No new migration**: the drizzle definitions of the five log tables, `push_outbox` and
  `oauth_grants` now name `user_id` and `membership` (0052), so this step must deploy after
  0052 is live. `users` and `memberships` moved to `@metro-labs/connectors/db/member-schema`
  (re-exported by the api's schema) so mcp.metro.box and gateway.metro.box can read them.
- **api.metro.box** (`apps/api/src/access/`): `GET /api/access` (`{keys, gateway}`),
  `POST /api/access/keys` (201 `{key, token}`; label 1 to 64, scopes default `connectors`,
  `gateway` 403 without the grant, 10 live keys, 409), `DELETE /api/access/keys/<id>`
  (own key only, else 404); `GET`, `DELETE /api/organization/members/<membership>/keys[/<id>]`
  (admins, mounted before the members routes); `GET /api/access/approvals` and
  `POST /api/access/approvals/<id>` (a member their own, an admin every member's; 404
  otherwise). Each approval also carries `connectorKey` and `connectorUrl`, which the page's
  approval reader uses. `POST /api/oauth/grants/<id> {decision: 'allow', self: true, scopes}`
  for any member, and `GET` of a grant answers `admin`. `access` is a reserved slug.
- **mcp.metro.box**: the member identity `{member: true, owner, membership, user, tokenId,
  scopes, admin}` (`MemberIdentity`, `@metro-labs/connectors/db/member-tokens`) is not an
  agent identity, so every agent-only function keeps its `DeliveryIdentity` type and a
  member cannot reach it; the shared paths take `McpIdentity` (`apps/mcp/src/identity.ts`).
  The grant merge is a `people` layer on `ConnectorPolicyLayers`: per group the most open
  grant wins, then the organization rule and the stricter wins (`openestConnectorPolicy`).
  Asks, links and phone notifications for a person go through `apps/mcp/src/asks.ts`.
  `/oauth/token` on a grant with a membership makes a member key.
- **gateway.metro.box**: a member key with the gateway scope, while the member is an admin or
  holds the gateway grant (read on every request), runs the organization's default route.
- **Where it differs**: `admin` on a member identity comes from `memberships.role` at each
  request (the api reads the token's role, which may lag 10 minutes). By-agent usage lists
  (`agentCounts`, the gateway's agents) leave out a person's rows; totals and days count them.
  The connector Activity feed lists a person's calls with `agent: null`, `user` and `agentName`
  the person's name. At step 4 a member's memory reads were not counted, the page could drop a
  person's calls, and tool descriptions other than `tool_call`'s approval line said "this
  agent"; the follow-ups below changed all three.
- **Tests**: `apps/api/test/own-access.test.ts`; `apps/mcp/test/member-access.test.ts`,
  `member-memory.test.ts` (fixture `member-fixture.ts`) and a member grant in
  `oauth.test.ts`; `apps/gateway/test/member-key.test.ts`; the people layer in
  `packages/http/test/connector-policy.test.ts`.

## What step 5 built (servers), and where it differs (2026-12-09)

The box release that sends askers everywhere is built separately; this is mcp.metro.box and
gateway.metro.box. **A grant in a chat is a guard, not a sandbox**: the box decides who the
askers are, and the agent's own session holds the agent's whole access (see Security).

- **Who asks** (the contract with the box): `_meta["box.metro/chat"].users`, the user ids the
  turn answers, read on `tool_call` (as today), `tool_search`, `list_connectors`, `skill`,
  `skill_file` and `memory`, only from a box's own token; an access key's or a member key's
  is ignored. The list is read by `chatAskersOf` (`@metro-labs/http/mcp-server-protocol`): at
  most 20 ids (`CHAT_ASKERS_MAX`, which the box already cuts to), each of the user id shape;
  only a missing list means no askers, so the call is the agent's own, unchanged; an empty,
  malformed or over-long list means the box could not tell who asked, so the call may use
  nothing but the agent's own memory (`chat-turn.ts`, fail closed). The gateway reads the list
  from the header `x-metro-chat-users: <id>,<id>` (`CHAT_USERS_HEADER` in
  `@metro-labs/core/chat`, `chatUsersOfHeader`); there a missing or empty header leaves the
  model choice as it is.
- **One access read per call** (`askerAccess` in `@metro-labs/connectors/db/asker-access`):
  the askers' memberships in the identity's organization with the `item_grants` of each asker
  who is not an admin, in one query (`memberGrants`, `grantReaches` taking the membership
  column; 2026-12-18, it was one read per asker after the memberships), then, only when an
  asker is not a member, the guests who write and the Everyone grants, read side by side
  (`outsideGrants`). An asker who is not
  a member allows nothing, **unless they are a guest who writes in a chat of that organization**
  (a `chat_members` row with `guest` and `access = 'write'`, `writingGuests`, 2026-12-17,
  `docs/CHATS.md`), who counts with the grants of the built-in Everyone role only; a failed read
  of the guest seats allows nothing; askers who are all admins restrict nothing (`null`, the agent's
  own access). Otherwise it answers, for connectors and collections, only the items every
  restricting asker has a grant on, each with every asker's grant policies, and for skills
  their ids. Nothing is cached.
- **Connectors** (`agentConnectors` in `catalog.ts`): the agent's assignments filtered to
  those items, each with an `askers` layer (`ConnectorPolicyLayers.askers` in
  `@metro-labs/http/connector-policy`: each asker's grants merge most open, then the askers,
  the agent's assignment and the connector's own rule, the stricter wins at each step).
  Keys are made over the agent's whole list first, so a tool keeps its name in a chat.
  `tool_search` and `list_connectors` hide the others; `tool_call` answers `not_found` "No
  connector named "x" is available to this agent in this chat", the same as one that does
  not exist, and never reaches the vendor. The `tool_search` description (`tools/list`, read
  at the session's start with no askers) still names every connector of the agent.
- **Skills** (`skills.ts`): `skill` and `skill_file` cover only the agent's skills every
  restricting asker is allowed ("No skill named x is available to this agent in this
  chat"); Metro's own `stage` and `memory` are never items. `tools/list` is the agent's,
  since it carries no askers.
- **Memory** (`memory-collections.ts`): the agent's own memory (`/memories/`) is always
  readable and writable, whoever asks. The other collections given to the agent are listed,
  reached and searched only when every restricting asker is allowed them, with the askers'
  merged policy stricter than the agent's; `metro/memory` (the session's memory section)
  carries no askers and is unchanged.
- **Gateway** (`apps/gateway/src/chat-askers.ts`): for a box's token, when the header names
  someone who is not a member, or a member who is not an admin and has no gateway grant
  (`askersMayUseGateway`), `x-metro-model` is dropped and the route's own model answers;
  `x-metro-effort` is untouched. A failed read drops the pick too. The header is removed
  before anything goes upstream, for every caller.
- **Approval audience**: `/v1/approvals` adds `audience` to each approval (`McpApproval`,
  parsed by `mcpApprovalsOf`; an older box ignores it): `null` for every member, else a
  list of user ids (at most `APPROVAL_AUDIENCE_MAX`, 1,000). It is the members allowed the
  connector or collection now plus every admin (`itemAudience`; `null` when that is every
  member, as when Everyone is granted), narrowed to the call's askers when the call had
  askers. **Where it differs**: `mcp_approvals` has no column for askers and this step adds
  no migration, so the askers are read back from the approval's phone notification row
  (`push_outbox.audience`, `askedAudiences`). The daemon is woken only once that row is
  written, but the other machine's one-second poll can deliver a just-asked approval first,
  with the item's audience; a box should keep using its own chat askers (`chat-marks.ts`)
  for a chat's approval, as today. A waiting approval never gains people: someone allowed
  after the Ask is not added, someone no longer allowed drops out.
- **Phone notifications** follow the same rule: a chat call's go to its askers (as before;
  an empty or malformed list still notifies nobody), any other agent call's to the members
  allowed the item and the admins (`audience` null, every member, when Everyone is
  allowed). A stored audience now holds up to 1,000 ids (`pushAudience`, `queuePush`).
- **Tests**: `apps/mcp/test/chat-askers.test.ts`, `chat-askers-memory.test.ts`, the people of
  `approval-push.test.ts`, `apps/gateway/test/chat-askers.test.ts`, the askers layer in
  `packages/http/test/connector-policy.test.ts` and the audience and header in
  `mcp-server-protocol.test.ts`.

## Follow-ups (2026-12-10)

- **A member's own calls in Activity**: the feed answers a person's call with `agent: null`, `user`
  and their name in `agentName`, and the page shows the person (their picture from the members
  list, name else email, then "own access"; a removed member keeps the stored name) where an agent
  would be. `people=1` on `GET /api/connectors/activity` and `…/activity/stats` keeps only those
  calls (`isNotNull(user_id)`; with `agent` it is a 400). The chips are All, each agent, then Own
  access, shown once the organization has an agent (`callerChoices` in `lib/activity-callers.ts`).
  A member sees the agents' calls of connectors they are allowed and, of people's own calls, only
  their own (`user_id` theirs, on a connector they are still allowed), in the feed and in every
  count of the stats, `people=1` included (`viewer` on `CallFilter` and `StatsScope`); an admin sees
  everyone's.
- **A member's memory reads are counted** (migration `0054_people_memory_reads`, journal `when`
  1797609600000): `memory_reads.agent` is nullable, `user_id` is added (no foreign key), a check
  keeps exactly one of the two, and the primary key became two unique indexes, `(agent, note,
  day)` and `(user_id, note, day)`, so the running code's `ON CONFLICT (agent, note, day)` keeps
  working. mcp.metro.box counts a member key's `view` as `user_id` (`personNote`), kept only for a
  member of the organization. A person's read counts for the collection of the note: on its agent's
  memory page (the note's reads, the totals), in the organization's totals, Most read and Not read,
  and as `people: {reads, lastReadAt}` on `GET /api/memory/usage`, which the page shows as a Read by
  people tile ("from their own tools"); a member counts only the reads of collections shared with
  them. Moving an agent drops people's reads of its notes. **Shipped in two PRs**: the migration
  alone first (mcp.metro.box runs no migration), then the code that names `user_id`.
- **Words for a person**: with a member key, nothing mcp.metro.box writes names an owner. The
  instructions, every tool description and schema (`tool_search`, `tool_call` with its `approval`
  property, `list_connectors`, `skill`, `skill_file`, `memory`) and every answer (an Ask, a denied
  or blocked call, the 50 waiting requests, a collection or a skill not shared, a rename across
  collections, the rate limit, an unknown tool, a connector no longer shared) speak to the person:
  "shared with you", "your organization", "runs with your own access, so it needs your approval",
  "Blocked by your organization's policy", "You or an admin of your organization denied this call"
  (`mcpServerTools(…, 'self')`, `skillTools(…, true)`, `listConnectorsTool(true)`,
  `memoryTool(true)`, and `deniedText`, `policyWords` and the reworded `TOO_MANY_PENDING` in
  `apps/mcp/src/asks.ts`). What others wrote is passed as written: a skill's own text (Metro's
  `stage` and `memory` included), a note, a connector's tools and answers. Agents and access keys
  keep every word they had. `member-words.test.ts` checks a member's instructions, whole tool
  list, Asks and the reworded refusals (blocked, denied, 50 waiting, for `tool_call` and
  `memory`) for "owner".
- **Chat approval buttons**: in a chat's live reply, Approve and Deny show only to the author of the
  message the reply answers (the one the runner names in `{t: 'ask', of}` for a main-thread prompt);
  anyone else reads "Only <name> can answer this." (`onlyAnswerer` in `lib/chat-askers.ts`). A box
  older than beta.359, which lets anyone answer, keeps the buttons for everyone. **Not done**: a
  prompt in a post (a worker's, `/api/chat/live`) works for the messages that started that worker,
  which the page cannot know; the box would need to send them, for example `askers: [user id]` on
  each waiting `approval` part of the turn and live answers, from `proc.asks`.

## Machines (2026-12-16)

Less asked for a Machines section in Settings with an Access tab: which roles and members have access to a machine.

- **A machine is the server of an agent of kind `box`**, named by the agent's id. There is no machines table: one agent has one server today, and the api already keeps the server's facts on the agent's row. When agents move to Infomaniak VMs the machine gets its own table.
- **A fifth grant kind, `machine`** (`item_grants.machine`, migration `0061`, references `agents.id` and goes with it). No policy, like a skill.
- **Decision (Less, 2026-12-16): a grant lets a member see the machine, nothing more.** Its row in Machines and its state (and its insights, size and storage until they went on 2026-12-18). Every change (restart, update, terminal, files, delete; resize, disk growth and the AWS link until 2026-12-18) stays for admins, on the api and on the box. Letting a member operate a machine would need the box to check a pass from api.metro.box, so a box release; not built.
- **Existing machines start allowed for Everyone** (the migration), **new ones for admins only** (no grant is written when an agent is added), as for the other kinds.
- **An agent that moves to another organization loses its machine grants** (`leaveOrganization`): they name roles and members of the organization it left.
- What a grant does not hide: the agent itself, and its address in the agent list (chats need it).

## Later

- A route of models per role (decision 4 keeps one switch).
- The askers of a worker's prompt in a chat, sent by the box, so its buttons show only to them.

## Agents (2026-12-30)

Less: "Can you make it so agents have access tab, similar than Connectors, so I can as an admin set
who has access to which agent?"

- **An agent, with a server or not, is a sixth kind of item** (`agent` in `item_grants`,
  `0082_agent_grants`), on or off, with no policy. Its Access tab (admins only change it) lists
  Everyone, roles and members like a connector's.
- **Every agent that existed is allowed for Everyone**, so nothing changed on deploy. A new agent,
  and one moved to another organization, starts for admins only.
- **A member without the agent does not see it at all**: it is absent from the agents list, and any
  change to it answers 404. They start no chat (private ones included) and no routine with it, their
  existing chats and routines with it are hidden (kept, and back when the access returns), nobody
  can add them to a chat with it (403 with their names), and they neither see nor answer its
  approvals, nor get its phone notifications.
- **Its machine and its own memory collection need the agent too**: a grant on either opens nothing
  without it. Shared collections, connectors and skills keep their own grants.
- **A routine whose maker lost the agent pauses** (`no_access`) instead of running.
- **Guests and public links are unchanged**: an admin shared that chat on purpose.
- **The box checks it as well**: a member's access token carries `agents`, the ids they may use
  (absent for an admin and in an older token, which are let in), and the box refuses a member whose
  list does not name the server it enrolled as (403). A token lives 10 minutes, so a change reaches
  a box within that time. A box on an older version does not check.
- One predicate for all of it: `packages/connectors/src/db/agent-access.ts`.
