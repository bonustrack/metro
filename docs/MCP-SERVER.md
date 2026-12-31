# mcp.metro.box

`apps/mcp` (package `@metro-labs/mcp`, on the Geneva server, `https://mcp.metro.box`)
is the one MCP endpoint for every agent's connectors, reached through the agent's daemon, or
directly with an access key of any agent, for example by an agent that has no server (see Access keys and agents without a server). It is its own app with its own
deploy, so a change to api.metro.box, the page or the daemon never redeploys it. Later it
will also serve memory.

## Why

Before (until 2026-10-14), each box received its connectors' credentials from
api.metro.box, kept them in memory, and published every connector to Claude Code as its own
MCP server: ten connectors meant ten servers and hundreds of tool definitions, and
credentials travelled to every box.

Now:

- The agent reaches every connector through two tools of its daemon's `metro` MCP server:
  `tool_search` (the design of Claude Code's `ToolSearch`) finds tools and loads their
  definitions, and `tool_call` runs them. Definitions load only when asked for.
- The daemon forwards both to `https://mcp.metro.box` with the agent's MCP token, which never
  leaves Metro's folder on the box.
- Every connector call runs from mcp.metro.box. Credentials never leave Metro's servers.
- The endpoint stays a plain MCP server: any MCP client holding a token can use it.

Claude Code has one Metro server, `metro` (the daemon on the box: the two connector tools,
and its own tools for chats, workers, memory and the machine). Claude Code names the connector
tools
`mcp__metro__tool_search` and `mcp__metro__tool_call`.

## The agent's view

mcp.metro.box is Streamable HTTP at `/` (also `/mcp`), JSON answers, no session state. The
address shown to people is `https://mcp.metro.box` (since 2026-11-15, Less); `/mcp`, with its
own protected resource metadata, stays served because services already use it. Every
request carries `Authorization: Bearer <MCP token>`, or `Authorization: Bearer <access key>`
for an agent without a server. The daemon's `metro` server publishes
the same two tools with the same schemas, descriptions and annotations (one source,
`packages/http/src/mcp-server-tools.ts`), and passes each call and its result through.

### `tool_search`

- Input: `{ query: string, max_results?: number }` (default 5, at most 20).
- Query forms, as `ToolSearch`:
  - `select:notion.search,linear.create_issue` returns those exact tools.
  - Keywords (`notion create page`) rank tools by how well their name and description match.
  - `+linear issue` requires `linear` in the tool name and ranks the rest by the other words.
- Output: one text block in the `ToolSearch` encoding, then one line showing how to run
  them:

  ```
  <functions>
  <function>{"name":"notion.search","title":"Search pages","description":"…","parameters":{…JSON schema…}}</function>
  </functions>
  Call these with tool_call: {"calls":[{"tool":"notion.search","arguments":{…}}]}
  ```

  No match answers `No tool matched "<query>".`, names the agent's connectors and suggests a
  broader query or `select:` with an exact name.
- Every answer also carries `structuredContent`:
  `{connectors: [{key, name}], tools: [{name, title, connector, description, inputSchema}], note}`.
  `connectors` is every connector the agent may use (not only those the query touched), with
  the name the owner gave it on metro.box; `tools` is what this search found, `connector` being
  its key, with the same description and schema as the text; `note` is the call hint, or the
  no-match sentence. No `outputSchema` is declared.
- **The structured copy must hold everything the text holds.** Claude Code (2.1.287, the one
  the Agent SDK bundles) gives the model only the JSON of `structuredContent` when a result has
  one, and drops the text blocks. Until 2026-11-06 the tools there had only name, title and
  connector, so an agent never saw a schema.
- A tool's `title` is the vendor's `title`, else its `annotations.title`, else its id in words
  (`attach_receipt` reads `Attach receipt`, `toolTitleOf` in `@metro-labs/http/connector-tools`).
  The page's connector explorer shows the same title.
- Text names a connector as its key, followed by its name in brackets when the name is more
  than the key in other letters: `notion, x50-rosa-bonustrack-co (X50 rosa@bonustrack.co)`
  (`connectorLabel`). In the tool's description the names are dropped past 900 characters.
- The tool's description (from `tools/list`) names the agent's connectors. The daemon reads
  it at start, every 5 minutes and after it registers the token, and tells the session with
  `notifications/tools/list_changed` when it changes.
- Tools the owner blocked are never returned.

### `tool_call`

- Input: `{ calls: [{ tool: "notion.search", arguments: { … }, approval?: "abcde" }] }`, 1 to
  10 independent calls, run in parallel, answered in order. A malformed input answers with
  the expected shape: `{"calls":[{"tool":"notion.search","arguments":{"query":"roadmap"}}]}`.
- Output: for each call, a text header `[1] notion.search` followed by the vendor's content
  blocks as they came (text, images, resources), or one line saying why it did not run
  (`not_found`, `needs_approval`, `denied`, `blocked`, `signin`, `unavailable`,
  `vendor_error`). The result is an error only when every call failed.
- An unknown connector or tool answers `not_found` with up to 3 of the closest tool names
  and "Run tool_search first."
- A tool name is `<connector key>.<tool>`. The key is the connector's name as a slug
  (`n8n-anderra`), with a short suffix only when two connectors assigned to the same agent
  share a slug. Keys are stable while the agent's assignments do not change.

### `skill` and `skill_file` (2026-12-05, `docs/SKILLS-OVER-MCP.md`)

An agent with organization skills (given on metro.box's Skills page) gets two more tools, after
`list_connectors`; an agent with none gets neither, unless it gets Metro's own `stage` and
`memory` (every access key, and a box whose daemon sends `x-metro-skills: builtin`; their texts are
`packages/cli/skills/`, which the image ships). A box's own token may also call the JSON-RPC
method `metro/rules`, which answers the agent's standing rules (`METRO.md`). Both tools are
read-only and defined once in `packages/http/src/mcp-server-tools.ts` (`skillTools`). Details:
`docs/SKILLS-OVER-MCP.md`, step 3b.

- **`skill`** `{name, arguments?}` loads a skill: one text block with
  `Skill <name>, revision <n>, from metro.box.`, the skill's `SKILL.md` without its front
  matter, and its other files (path, size, executable) with how to read them. `arguments` (what
  a person typed after `/<name>`) replaces `$ARGUMENTS` in the skill, or is appended as
  `ARGUMENTS: …`; it is never stored. The description lists the agent's skills,
  `<name>: <description>` one per line, within about 8,000 characters (descriptions are cut,
  never names); a skill with `disable-model-invocation: true` is not listed but still loads by
  name. It carries `_meta: {"anthropic/alwaysLoad": true}`, so tool search never defers it. An
  unknown name answers a tool error naming the listed skills.
- **`skill_file`** `{name, path, revision?}` reads one file of the skill's current revision: text
  as text, anything else as an embedded resource (base64 with a type guessed from the
  extension). Pass the revision `skill` answered: when the skill changed since, the answer says
  so and asks to load it again, instead of mixing files of two revisions.
- **Every `skill` call is one use**: a `skill_uses` row (owner, agent and its name, skill id and
  name, revision, `box` or `key` with the access key's id, the thread and who asked when the
  caller sends `_meta["box.metro/thread"]` (`main`, `worker`, `chat`) and
  `_meta["box.metro/by"]` (`model`, the default, or `person`), and the time). Never the
  arguments or any content. `skill_file` is not a use. api.metro.box answers the counts to the
  page (`GET /api/skills/usage`, `GET /api/skills/<id>/usage`, `docs/rules/HTTP-API.md`).
- Skills are read from Postgres on every call, like assignments, so a skill given, taken away or
  changed on the page applies at the next call. Boxes forward the two since step 3 of
  `docs/SKILLS-OVER-MCP.md` (2026-12-05): the daemon lists them only while this server does,
  and writes `box.metro/thread` and `box.metro/by` itself.

### Skills as the MCP standard (2026-12-30, `docs/SKILLS-OVER-MCP.md`, The MCP Skills extension)

mcp.metro.box also speaks MCP 2026-07-28 and its Skills extension, so an app that loads MCP skills
itself (Claude Code, claude.ai, OpenCode) shows the same skills natively, for example
`/metro:<skill>`. Older clients, boxes included, are served as before.

### `skill_save` (2026-12-13, `docs/SKILLS-OVER-MCP.md`, Saving a skill)

A box's own token and an access key with `connectors` also get `skill_save`: the agent makes a skill
given to itself only, or changes one it made, with the checks and limits of a page save
(`docs/ORG-SKILLS.md`, Agents save their own skills). Marked `box.metro/forward`, so boxes forward it;
a box reads the tool list again after a save that worked. An organization admin's own key gets it too
(2026-12-31), for every skill that does not come from GitHub; never another member's.

## Permissions and approvals

Allow / Ask / Block per connector, for Read, Write and each tool, at the organization and
the agent level (the stricter wins). Read means the vendor marked the tool read-only;
anything else is Write. mcp.metro.box reads the policies from the database on every call.
The daemon applies no rule of its own to the two tools.

- **Block**: hidden from `tool_search`; `tool_call` answers
  `Blocked by the owner's policy for <connector> (<tool>).` (a member key reads `your
  organization's policy`, see Member keys).
- **Ask**: the first call answers `needs_approval` with a 5-letter id, the link
  `https://metro.box/#/<org slug>/<agent slug>/approvals/<id>` (ids where a slug is unknown,
  `agentNames` in `@metro-labs/connectors/db/agent-names`) and a sentence for the agent. For
  the box's own session it says Metro posts the link in the chat the request came from: do not
  post it there again or send a message only to say it waits, and give it only to someone outside
  that chat, or when no chat asked.
  mcp.metro.box records the request (tool, a digest of the arguments, a short preview)
  and hands it to the agent's daemon, which lists it on the page (with the connector's name,
  `connectorName` on `/v1/approvals`) and asks mcp.metro.box to post the same link in the last
  connector chat that wrote to the agent (`POST /v1/approvals/say`, `say.ts`: `Approval needed:
  Lisa wants to run update_page.` then the link, never the arguments). A call made with an access key
  is posted in no
  chat (it belongs to whoever holds the key, not to the agent's conversations): it waits on
  the page only, and its `needs_approval` tells the caller to give the person the link. Since 2026-11-15 only metro.box answers it, by
  any member of the organization. The answer goes back to mcp.metro.box, and when the agent's own
  session made the call (not an access key) the daemon tells the agent in its session
  (`Approved: notion.update_page (abcde)` or `Denied: …`). The agent
  then calls `tool_call` again with the same tool and arguments and `approval: "abcde"`.
  An approval works once, for exactly that tool and those arguments, within 10 minutes of
  the answer. Unanswered requests expire after 24 hours (denied). Answered, used and
  expired requests are deleted 7 days after their last change (the answer, else the
  request); a pending one is never deleted before it expired.
- **A phone notification on each new Ask** (2026-11-15): when the call creates a new
  pending request, mcp.metro.box writes one row in the `push_outbox` table (Postgres, shared
  with api.metro.box; one row per agent and approval id, `queuePush` in
  `@metro-labs/connectors/db/push-outbox`): "Emma needs your approval", "Update page on
  Notion", and the approval page link (`approvalLink`, with ids, the shape the phone checks), where any member answers. api.metro.box sends it to every member's phone within a few seconds (see
  `docs/rules/HTTP-API.md`). A call a box's daemon forwards from a metro.box chat carries who
  asked (`_meta["box.metro/chat"] = {users}`, read only from a box's own token): the row then
  keeps them as its `audience` and only they are notified, and an empty or malformed list
  queues nothing (2026-12-04, `docs/rules/TOOL-POLICIES.md`). Since step 5 of
  `docs/ROLES-AND-ACCESS.md` any other call's row names the members allowed the connector or
  collection and every admin, or no audience (every member) when Everyone is allowed. Every `tool_call` answer also names
  the approvals it asked for (`_meta["box.metro/approvals"]`), so a box matches each approval to the
  exact call that caused it. The same call asked again reuses its pending id and writes
  nothing; the row never holds the arguments or the preview. The write happens after the
  answer is decided and is never waited for, so the agent gets `needs_approval` at the same
  speed, and a failed write is one warning. **mcp.metro.box never calls Expo and never reads
  the members of an organization**: it is the service every agent and access key reaches, so
  it holds nothing that lists every user and organization. Agents with and without a
  server get it. The Claude Code prompts and the videos a box asks about itself do not
  notify yet; the box will queue them through a signed api.metro.box route into the same
  outbox.
- The agent can never approve its own call: answers come only from the daemon's signed
  requests (the enrollment signing key lives in Metro's folder, which the agent user cannot
  read) after a member of the organization answered on the page.
- `tool_call` is a worker tool: the orchestrator guard denies it on the main thread, as it
  denied every connector tool before. `tool_search` is allowed everywhere.

## The MCP token

- 32 random bytes, `mcp_<base64url>`. The daemon creates it when the agent is enrolled (or
  when it has none), sends only its SHA-256 to mcp.metro.box with a signed request, and
  keeps the token in Metro's own folder (`<agents dir>/mcp-token`, 0600, the metro user's).
- The daemon sends it as `Authorization: Bearer <token>` on each forwarded `tools/call` and
  `tools/list`. The agent user never sees it: the agent view does not carry it, and a copy
  an older daemon put there is removed. A 401 makes the daemon register the token again.
- Enrolling again replaces it. A token whose agent left its organization stops working at
  once.

## Access keys and agents without a server

Since 2026-10-23 an agent row may have no server (`agents.kind = 'remote'`, no `host`): an
organization admin creates one on metro.box (Agents, New agent, Without a server) only to
give a person's own Claude Code, or any MCP client, the organization's connectors. Any agent,
with a server or not, can have access keys.

- **Access keys** (`agent_tokens`): an admin creates a key on the agent's Access keys tab, or in
  the Tools tab of an agent with a server (`POST /api/agents/<id>/tokens {label}` on api.metro.box). The key is `mcp_` plus 32
  random bytes in base64url, the shape of an MCP token, answered once; only its SHA-256 is
  stored. At most 20 live keys per agent; Revoke (`DELETE …/tokens/<id>`) keeps the row with
  its `revoked_at`. Claude Code:
  `claude mcp add --transport http metro https://mcp.metro.box --header "Authorization: Bearer <key>"`.
- **Authentication**: a bearer is looked up first as a box's MCP token
  (`agent_keys.mcp_token_hash`), then as an access key that is not revoked, of an agent row
  still in the key's organization. Deleting the agent deletes its keys; moving it to another
  organization drops them. The key's `last_used_at` is written at most once a minute per key
  (in memory per machine), never awaited, with one logged failure. Before api.metro.box ran
  migration `0019` the `agent_tokens` table is missing: boxes work, every access key is a 401,
  and that is logged once.
- **Everything else is the same**: assignments, policies, `tool_search`, `tool_call`, the
  `mcp_approvals` rows and the `mcp_calls` activity; a key of an agent with a server works as
  that agent. Only the words differ: `initialize` answers instructions without the worker
  rule, and the `needs_approval` line of `tool_call` and of a result says where the owner
  answers: on the agent's page on metro.box for an agent without a server, and on the
  same page for a key of an agent with a server, whose request goes through its daemon's
  approval relay as any other. The request row records who made the call (`origin`: `box` for
  the daemon's MCP token, `key` with the access key's id in `token`, migration `0020`), and the
  daemon gets `origin` and the key's label: its chat prompt reads
  `Approval needed: notion.update_page (from an access key: Laptop)`, and after the answer it
  tells its own session nothing, since that session never made the call (until 2026-10-23 it
  posted the `Approved: …` notice there too). The person holding the key repeats the call
  with `approval: "<id>"` once the owner answered. Each caller has its own pending request
  for the same call (the daemon's session, and each access key), so one never waits on
  another's prompt.
- **Ask of an agent without a server is answered on metro.box** (Less, 2026-10-23: the agent has no chat): no daemon
  relays the request, so the page shows it as an approval card on the agent's page
  (`GET /api/agents/<id>/approvals`) and any member answers it
  (`POST /api/agents/<id>/approvals/<approval id> {decision}`), as on a box's page. Listing is
  a plain read: a request older than 24 hours is left out, and only an answer expires rows. The answer moves the row to
  `allow` or `deny` exactly as `/v1/approvals/answer` does (same 24 hour expiry, same single
  use within 10 minutes). Nobody tells the agent: the person repeats the call, or asks the
  agent to, with `approval: "<id>"`. These routes refuse an agent with a server (409), whose
  approvals its daemon keeps.

## Sign in with Metro (OAuth)

Since 2026-11-04 an MCP client can add `https://mcp.metro.box` (or `/mcp`) with no key at all
(Less: "the biggest gap", after comparing Picnic and Composio, whose endpoints claude.ai and
ChatGPT can add as custom connectors). mcp.metro.box is its own OAuth authorization server,
per the MCP authorization spec, and the token it issues is an ordinary access key.

- **Discovery**: a 401 from `/` or `/mcp` carries `WWW-Authenticate: Bearer
  resource_metadata="https://mcp.metro.box/.well-known/oauth-protected-resource[/mcp]",
  scope="connectors"`. The protected resource metadata names mcp.metro.box as the
  authorization server, and `/.well-known/oauth-authorization-server` lists
  `/oauth/authorize`, `/oauth/token` and `/oauth/register`, public clients only (`none`),
  PKCE `S256` only, `authorization_code` only. These answer CORS to any origin.
- **Registration stores nothing** (`apps/mcp/src/oauth/clients.ts`): the client id is
  `mc1.<base64url JSON {name, redirect uris, issued at}>.<HMAC>`, signed with a key derived
  from `METRO_CONNECTORS_KEY` (HKDF, `metro-mcp-oauth-client/v1`), so anyone may register as
  often as they like and no table fills up. 1 to 5 return addresses: https, http on a
  loopback host (any port at sign-in, RFC 8252), or an app scheme like `cursor://`; never
  `javascript:`, `data:`, `file:`, a fragment or a user name. The name is cut to 64
  characters and defaults to "An MCP client".
- **Authorize** checks the signed client and the return address first and answers a plain
  400 page when either is wrong (no redirect to an address it cannot trust); any other
  error (no PKCE S256, a `resource` that is not mcp.metro.box, see also AI models only below)
  goes back to the app as
  `error=…`. A good request opens an `oauth_grants` row (15 minutes; at most 5,000 wait at
  once, then authorize answers 503, since anyone may open one) and sends the browser
  to `https://metro.box/#/connect/<grant id>` (`METRO_APP_URL` overrides the origin).
- **Consent is on metro.box** (`AppConnectPage.tsx`, route `{kind: 'app-connect', grant}`):
  a person not signed in goes through the login and comes back to it. The page shows the
  app's name and where it returns, and an **organization admin** picks one agent of the
  tab's organization (access keys are admin-only, so this is too), with a Memory switch, off
  by default (2026-12-06, step 3 of `docs/MEMORY-OVER-MCP.md`). Connect calls
  `POST https://api.metro.box/api/oauth/grants/<id> {decision: 'allow', agent, scopes}`
  (`scopes` a list of `connectors` and `memory`, absent from an older page; `connectors` is
  always kept, anything else is a 400), which checks the agent is in the organization and has
  fewer than 20 live keys, stores the SHA-256 of a new single-use code (`mcc_…`, 5 minutes)
  with the owner, agent, admin and scopes (`oauth_grants.scopes`, `0047`), and answers the
  return address with `code` and `state`; the page goes there. Decline (any member) answers
  `error=access_denied` and deletes the grant. `GET …/grants/<id>` answers only the app's
  name, the return host and the expiry, never the code or the state.
- **Token** (`/oauth/token`, form or JSON): the code is deleted as it is read (single use),
  and must be unexpired, issued to the same client, with the same return address when one
  is sent, and match the PKCE verifier. Then the access key is made with
  `createAgentToken` (label: the app's name, `created_by`: the admin, the grant's scopes:
  `connectors`, plus `memory` when the admin switched it on; a grant with no scopes, from an
  older api.metro.box, means `connectors`; an agent deleted or moved since gets no key) and
  answered as `{access_token, token_type: 'Bearer', scope}`, `scope` the key's scopes
  separated by a space. Both metadata documents list `scopes_supported: ["connectors",
  "memory"]`. mcp.metro.box started before `0047` still opens a grant and redeems a code
  (the insert names only the older columns, and the redeem reads them alone when `scopes` is
  missing). No `expires_in` and no refresh token: an access key does
  not expire, and revoking it on the agent's page is how access ends, like any other key.
- **Nothing else changes**: the key is an access key, so assignments, policies, approvals
  (with the key's label, the app's name), `mcp_calls` and Revoke work as for a key pasted by
  hand. Not done yet: client ID metadata documents (CIMD), and choosing another organization
  on the consent page (switch organization first).
- **Yourself** (2026-12-09, step 4 of `docs/ROLES-AND-ACCESS.md`): any member may allow a
  sign-in for themselves, `{decision: 'allow', self: true, scopes}` (same scopes;
  `gateway` only for an app that asked for it, below). The grant then records the member's membership instead of an agent
  (`oauth_grants.membership`, `0052`), and `/oauth/token` makes a member key
  (`createMemberToken`: `member_tokens`, label the app's name, the grant's scopes, 10 live
  keys per member, the membership checked again). `GET …/grants/<id>` also answers `admin`.
- **AI models only** (`scope=gateway`, 2026-12-28, for Heartbeat, a phone app that counts
  calories with the organization's models): the one scope an app can ask for that changes
  anything. Before it, authorize ignored `scope`, and it still does for no scope, `connectors`,
  `memory` and unknown words, so Claude, ChatGPT and Cursor see no change.
  - **What is asked is kept** in `oauth_grants.requested` (`0079`, null for every other
    sign-in) and `GET …/grants/<id>` answers it as `requested`. The page then shows one row,
    AI models, says the app gets nothing else and cannot read connectors or memory, and sends
    `scopes: ['gateway']`.
  - **Least privilege is held by the server**: `approveGrant` takes exactly `['gateway']` for
    such a sign-in (an old cached page that sends `connectors` gets a 400 and the grant stays
    open) and never `gateway` for any other. A check constraint says the same: the approved
    scopes must be among the requested ones. The key has the `gateway` scope alone, so
    mcp.metro.box refuses it.
  - **One purpose per sign-in**: `gateway` with `connectors` or `memory` goes back as
    `invalid_scope`. Unknown scopes beside it (`offline_access`) are left out, and the `scope`
    of the token answer says so.
  - **`resource`** may be absent or `https://gateway.metro.box`. An MCP client always sends the
    mcp.metro.box one, so it cannot get `gateway` by accident (`invalid_target`), and an app that
    sends the gateway one to an older mcp.metro.box gets `invalid_target`, never a key for
    connectors.
  - **Not advertised**: `scopes_supported` stays `connectors` and `memory` in both documents,
    because MCP clients ask for every scope they read there. RFC 8414 lets a server leave one out.
  - **Yourself needs the gateway shared with you** (admins always have it): checked when the
    person allows it (`requireSeatGateway`, 403), again when the code becomes a key (400
    `invalid_grant` with the same sentence), and by gateway.metro.box on every call. The page
    says so before that, and its button goes back to the app with `error=access_denied` and the
    sentence as `error_description`. For an agent, the admin decides, as for any of its keys.
  - **Before `0079`** a sign-in for `gateway` answers 503 instead of becoming one for
    connectors; every other sign-in works.
  - **Anyone can register any name and app scheme**, and this scope spends the organization's
    plans. The page shows the return address and asks to allow it only when the person started
    it in that app. A key is revoked like any other.

## Member keys (2026-12-09, step 4 of `docs/ROLES-AND-ACCESS.md`)

A member's own key (`member_tokens`, made on metro.box's Your access page or by Sign in with
Metro as yourself) reaches mcp.metro.box as that person, never as an agent:

- **Identity** (`token.ts`): after a box token and an access key, a live member key whose
  membership is still in the key's organization gives `{member: true, owner, membership,
  user, tokenId, scopes, admin}` (`MemberIdentity`). It has no `agent`, so the agent-only
  paths (they take `DeliveryIdentity`) cannot receive it: `metro/rules` and `metro/memory`
  answer -32601, and the signed `/v1/*` routes never see a bearer. Its `last_used_at` is
  written at most once a minute, never awaited.
- **What it reaches**, read from Postgres on every call (each query also requires the key
  live and the membership present): an admin every connector, skill and memory collection
  of the organization with no grant layer; a member those a grant reaches (Everyone, a role
  they are in, or them). With several grants of one connector, per group (read, write, a
  tool's own rule) the most open wins, then the connector's own organization rule applies
  and the stricter wins (`people` layer of `ConnectorPolicyLayers`, `openestConnectorPolicy`
  in `@metro-labs/http/connector-policy`). Collections merge the same way.
- **Memory**: the shared collections only, at `/memories/collections/<slug>/` (an agent's
  own collection included when shared); `/memories` lists them and anything else under
  `/memories` is refused. Writes are recorded as `kind` `person` by the user; each `view` is
  counted in `memory_reads` with the person's `user_id` and no agent (since `0054`,
  2026-12-10).
- **Ask**: an `mcp_approvals` row with `user_id` (agent null, `origin` `key`, the key's id),
  answered on api.metro.box by that member or an admin (`/api/access/approvals`, decision 5),
  linked as `https://metro.box/#/<org slug>/access/approvals/<id>`; once allowed, the same
  call with `approval` runs once within 10 minutes. The phone notification goes to that
  person only.
- **Logs**: `mcp_calls` and `skill_uses` rows carry `user_id` (agent null) and the person's
  name, else email, in `agent_name`.
- **Words** (2026-12-10): nothing Metro writes for a member key names an owner. The
  instructions, every tool description and schema and every answer speak to the person
  ("shared with you", "your organization"): `tool_search` ends "Tools your organization blocked
  are never returned.", a blocked call answers `Blocked by your organization's policy for
  <connector> (<tool>).` (`memory`: `Error: blocked by your organization's policy: you may not
  …`), a denied one `You or an admin of your organization denied this call (approval <id>).`,
  a request past the 50 waiting `50 approval requests are already waiting for you or an admin
  of your organization.`, and the `approval` property reads "a call you or an admin of your
  organization approved". What others wrote (a skill's own text, a note, a connector's answers)
  is passed as written. Agents and access keys keep their words.

## What an agent does in a member's chat (2026-12-09, step 5 of `docs/ROLES-AND-ACCESS.md`)

A box's own token may name the people a chat turn answers (`_meta["box.metro/chat"].users`)
on `tool_call`, `tool_search`, `list_connectors`, `skill`, `skill_file` and `memory`
(`chat-turn.ts`); an access key's or a member key's is ignored. A missing list is the
agent's own call, unchanged; an empty or malformed one means the box could not tell who asked,
and the call may use nothing but the agent's own memory. With askers, an item is usable only when
every asker is allowed it (`askerAccess`: an admin restricts nothing, someone no longer a
member allows nothing), and its policy is the askers' strictest merged grants, then the
agent's assignment, then the item's own rule. Hidden connectors and skills answer as if they
did not exist; the agent's own memory stays readable and writable in every chat. It is a
guard, not a sandbox: the box names the askers.

## The daemon's view

Requests are signed with the agent's enrollment key (`MetroAgent` scheme,
`packages/http/agent-signature`), like its enrollment requests to api.metro.box. Shapes,
limits and validators live in `packages/http/src/mcp-server-protocol.ts`.

| Request | Body | Answer |
| --- | --- | --- |
| `POST /v1/token` | `{ tokenHash }` | `{ ok: true }` |
| `POST /v1/approvals` | `{}` | `{ approvals: [{ id, connector, connectorName?, tool, preview, requestedAt, origin?, keyLabel?, audience? }] }`, held up to 25 s while there is none. `origin` is `box` (the daemon's own session asked) or `key` (an access key asked, with its `keyLabel`, never the key); absent for a request recorded before `0020`. `audience` (step 5 of `docs/ROLES-AND-ACCESS.md`) names who may see and answer it: `null` for every member, else user ids (1,000 at most): the call's askers when a chat asked, else the members allowed the connector or collection and every admin |
| `POST /v1/approvals/answer` | `{ id, decision: "allow" \| "deny" }` | `{ ok: true }`, 404 for an unknown or already answered id |

While a request waits, mcp.metro.box does not read for it alone: each copy keeps one shared
watch per long poll (`watch.ts`, 2026-12-18) that asks once a second, in one query for every box
waiting on that copy (500 a query at most), which agents have an approval to deliver
(`deliverable`) or an event to hand over (`dueAgents`), and wakes only those, which then read
their own rows as before. A request or an event this copy records itself (an Ask from
`tool_call`, an event its webhook accepted) wakes its box at once. A box that disconnects
leaves the watch, and nothing is read while nobody waits. No LISTEN/NOTIFY (PgBouncer pools
transactions). Measured with ten waiting boxes on PGlite: 20 queries a second for approvals
became 1, 2 for events became 1; a row the other copy wrote arrives within about a second
(approvals were already about one second, events up to 5 s), one this copy wrote at once.

The daemon keeps one `/v1/approvals` request open at a time, merges what it receives into
its pending approvals (chat prompt, page list, 24 h expiry), and sends each answer back.
It tells its session the answer only when `origin` is not `key`; an unknown `origin` is
read as none, which keeps the behaviour from before 2026-10-23.
The server sends a pending approval again every minute, so the daemon keeps the ids it
already posted in chat (`<agents dir>/mcp-approvals.json`, a day at most): after a restart
it holds such an approval again on the chat it was posted to, without posting it twice.

The daemon also forwards the agent's `tool_search` and `tool_call` (`skill` and `skill_file` are the daemon's own since 2026-12-31, read with the skills standard, `docs/SKILLS-OVER-MCP.md`, Step B) as JSON-RPC `tools/call`
to `<url>/` with the MCP token (120 s per call), returns the server's `result` as it came,
and answers a tool error itself when the agent is not enrolled ("Connectors are not set up
on this agent") or the server cannot be reached ("mcp.metro.box is unavailable, try
again."). It never logs arguments, results or the token.

The daemon talks to `https://mcp.metro.box` unless `METRO_MCP_SERVER_URL` names another
url (https, or http on this machine only); an empty value turns the client off.

## Inside mcp.metro.box

- Reads connectors, assignments, policies, agent keys and access keys from api.metro.box's
  Postgres (the same database; migrations still run from `apps/api` only), and the skills given
  to each agent with their files. Its own tables: the token hash on the agent key row,
  `mcp_approvals`, `mcp_calls` and `skill_uses`; it writes only
  `last_used_at` of `agent_tokens`, which api.metro.box owns, and inserts `push_outbox` rows,
  which api.metro.box sends and deletes.
- **Reads Postgres in as few round trips as it can, never from a cache** (2026-12-18,
  `token.ts`, `bearerWithConnectors` and `bearerWithSkills` beside `findBearer` in
  `@metro-labs/connectors`): a request body of 64 KiB or less is read before the token is
  looked up, so one query finds the bearer (a box token, an access key, a member key) and,
  for a box or an access key, the assignments with their connector rows (`tools/list`,
  `tool_search`, `tool_call`, `list_connectors`) or the skills given to the agent (`skill`,
  `skill_file`); `tools/list` sends both queries side by side. Each query keeps every check
  the separate reads had: the key live, the agent still in the key's organization, a box
  with an address, a connector or skill of that organization. A larger body, a member key and
  every other method read as before, after the bearer. `tool_call` opens the vendor
  credential from the connector row that query read, unless a tool list refresh started
  during the call, which may have renewed an OAuth sign-in: then it reads the row again. An
  Ask expires old requests while it looks for a waiting one and counts them, side by side,
  and reads the agent's slugs for the link at the same time. `test/round-trips.test.ts`
  pins the sequential queries of each path (a `tool_call` or `tool_search` of a box or an
  access key: 1, was 2 to 4; `tools/list`: 1, was 2).
- Opens a connector's credential with `METRO_CONNECTORS_KEY`, refreshes OAuth tokens (single
  flight, the same rules and uncertainty records as api.metro.box), and calls the vendor
  through the same safe egress (HTTPS only, no redirects, no private addresses, pinned DNS).
- Keeps each connector's tool list in memory for 5 minutes.
- Deletes the approval requests that are settled (`allow`, `deny`, `used`, `expired`) and
  older than 7 days, counted from the answer (else the request), at start and every hour on
  each machine, with one log line giving the count (`prune.ts`). Two machines running it at
  once is fine.
- Logs one line per call (agent, connector, tool, outcome, duration), never arguments or
  results.
- Writes one `mcp_calls` row per call (`call-log.ts`): owner, agent id and name, connector id,
  key and name, tool, outcome, duration and the time it ended, never arguments, results or
  an approval preview. The write happens after the call has its answer and is never waited
  for, so a database error never fails or slows a call; a missing table (this server
  deployed before api.metro.box ran migration `0018`) is logged once. The rows are kept for
  good, also after the agent or connector is deleted, and feed the page's Live activity
  through api.metro.box's `GET /api/connectors/activity`. About 33 MB per 100,000 calls.
- Writes one `skill_uses` row per `skill` load the same way: never awaited, a failure never
  fails the load, a missing table (deployed before api.metro.box ran `0045`) logged once.
  Kept for good, deleted with the organization.
- Opens a skill's contents with `METRO_CONNECTORS_KEY` (`metro-skill/v1`) and keeps each parsed
  `SKILL.md` and file list in memory per skill id and revision.
- Code shared with api.metro.box lives in `packages/connectors`.

## Connector events

A connector whose server offers events (the draft MCP Events Extension, webhooks) can deliver
them to an agent: mcp.metro.box subscribes for each agent that wants an event, receives the
signed POSTs at `/v1/events/<subscription row id>`, applies who can write, and hands the event
to the agent's box through `POST /v1/inbox`. The whole design is in `docs/CONNECTOR-EVENTS.md`.

## Deploy

- Two copies on the Geneva server since 2026-12-17 (`mcp-a`, `mcp-b` in `deploy/infomaniak/compose.yml`, deployed with api and gateway, `docs/INFOMANIAK.md`), `mcp.metro.box`. Before, Fly app `metro-mcp`, region `fra` (`iad` until 2026-12-15, moved with the database), two machines.
- Secrets: `DATABASE_URL`, `METRO_CONNECTORS_KEY` (the same values as api.metro.box), and
  nothing for phone notifications (`docs/PHONE-NOTIFICATIONS.md`).
- Deployed by every merge to `main`, with api and gateway (`.github/workflows/infomaniak.yml`).

## Rollout

1. Done (beta.304): mcp.metro.box, `packages/connectors`, the token and the approval relay
   in the daemon, next to the per-connector servers. A box got the `mcp` entry only when its
   daemon had `METRO_MCP_SERVER_URL` set.
2. Done (2026-10-14): every box switched (`METRO_MCP_SERVER_URL=https://mcp.metro.box`),
   every enrolled agent registered its token and reached its connectors through
   mcp.metro.box.
3. Done (2026-10-14): the old path is gone: credential delivery to boxes
   (`POST /api/agents/connectors`), the daemon's sync, runtime, relay, discovery and server
   keys, the per-connector `.mcp.json` entries, the daemon's connector gates and the Sync
   switch. `METRO_MCP_SERVER_URL` defaults to `https://mcp.metro.box`.
4. Done (2026-10-14): no Claude Code plugin, and one MCP server. The plugin's `mcp` server
   is gone: the daemon's `metro` server carries the two connector tools, renamed
   `tool_search` and `tool_call` (Claude Code: `mcp__metro__tool_search`,
   `mcp__metro__tool_call`, were `mcp__plugin_metro_mcp__find_tools` and `…call_tool`), and
   forwards them with the token, which no longer reaches the agent. The guard and the
   standing rules became hooks the daemon writes into `~/.claude/settings.json`.
