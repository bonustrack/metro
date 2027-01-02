# Chats on metro.box

Status: built on 2026-11-27 (Less: "start a chat with an agent from the Metro UI, like claude.ai").
Owner's decisions, asked before the build:

- **Each chat is its own Claude Code session** on the agent's server (same home, memory, skills and
  connectors as the agent), resumed when someone writes again. It does not see the agent's chat
  networks, and they do not see it. Text streams and tool calls show as they happen.
- **"Accessible for anyone" means anyone in the organization.** Since 2026-12-17 an admin can also
  share one chat outside it, with a guest by email or a public link (see Read only, guests and the
  public link). Nothing else is ever public.
- **Any member can start a chat** with any agent that has a server. The person who started a chat,
  or an organization admin, renames, shares and deletes it.

Since 2026-12-31 a chat can hold **any number of agents**. What this file says about "the agent" of a
chat is then true of each one: its own session, turns, workers and kept process. The rules between them
(who must answer, catch-up, pass, Stop all, budget, shared files and notes) are in
`docs/MULTI-AGENT-CHANNELS.md`.

## The shape

```
page ──(1) POST /api/chats/<id>/messages ──> api.metro.box   stores the message sealed,
     <─────────── send ticket ──────────────                 answers a short signed ticket
page ──(2) POST /api/chat/turns {ticket, text} ──> the box   checks the ticket offline,
                                                             runs `metro chat` as the agent
page ──(3) POST /api/chat/turns/<msg>/stream (SSE) ──> the box: parts as they come
box  ──(4) POST /api/agents/chats/reply (MetroAgent signed) ──> api.metro.box stores the reply sealed
```

- **api.metro.box is the authority** on who may read and write a chat. The box never decides it:
  it only accepts a **chat ticket** that api.metro.box signed for this person, this chat, this
  agent and this organization.
- **The box streams**; api.metro.box stores. A reply keeps running and is saved when the page is
  closed; reopening the chat attaches to the live reply again.
- An **agent without a server** cannot chat yet (409, and the page says so).

## Storage (api.metro.box, migration `0034_chats`)

- `chats` (owner, agent, `created_by`, sealed `title`, `shared` `private` or `organization`,
  `created_at`, `updated_at`), `chat_members` (who was added), `chat_pins` (one row per person and
  chat: a pin is personal; `position`, `0057_chat_pin_order`, 2026-12-12: the person's own order of
  their pinned chats, lowest first, null before they ever reorder, when activity orders them; a new
  pin takes the place above the first, and `PUT /api/chats/pins {chats}` sets 0, 1, 2… in the order
  given, only on that person's own pins, 200 ids at most, no repeats), `chat_messages` (`seq`, `role` `user` or `assistant`, `author` for a
  user message, `reply_to` for a reply, sealed `body`, `at`; one reply per message; `answered_by`,
  migration `0041_chat_answered_by`, the reply that answers a user message, see Reply now, post later);
  an assistant message with no `reply_to` is a post the agent made by itself (`0043_chat_posts`); an
  `event` message (`0053_chat_events`) is a line about the chat itself, see Rename lines.
  An `aside` message (`0060_chat_asides`) is a person's message said to another person, which the
  agent does not answer, see Mentions and words between people.
- A person's message body is `{text, files?, model?, mentions?}` (`model` is `{id, name, provider?, connection?}`: the id and the name
  of the model the composer showed when it was sent, its provider and, since 2026-12-22, the 11-character id of the
  account it runs on, `chatSentModelOf` in core, sealed with the
  body, see The model switch line and Model and effort): `files` describes up to 5 files of at most 64 MB
  (`ChatFile` in `@metro-labs/core/chat`: an id metro.box gives, a cleaned name, a MIME type, a
  size). The bytes are never on metro.box: they live on the agent's server (owner's call,
  2026-11-27), see Files. A message may be files only; the chat's title is then the first file's
  name.
- **Every title and message body is sealed** with `METRO_CONNECTORS_KEY` (AES-256-GCM, purpose
  `metro-chat/v1`, additional data owner and `<chat>/<message>` or `<chat>/title`), so a value
  copied to another chat or organization does not open. Without the key every chat route answers
  503. Ids, times, roles and who wrote are kept in clear.
- A chat is deleted with its last agent, or when that agent moves to another organization
  (`dropAgentChats` in the same transaction). With other agents in it, the chat stays and keeps what
  the agent wrote. Nothing is deleted by time.
- **Where a person reads a chat follows them to every device** (2026-12-16, Less: "it should be in
  sync across all devices"). `chat_reads.place` and `place_part` (`0062_chat_places`) hold the message
  at the top of that person's screen and how far into it the top edge is, in thousandths, or null at
  the end; pixels cannot be shared between a phone and a desktop. `PUT /api/chats/<id>/place` saves it
  (only a message of that chat), every read answers it, also the `same` answer, and it is not part of
  `rev`. The page (`lib/use-feed-place.ts`, rules in `lib/chat-place.ts`) saves one second after the
  person stops scrolling and when they leave, opens a chat there, and follows a place another device
  saved when the next read brings it, unless its own save is still on its way. A place it applied or
  wrote itself, or one within 2% of the same message, is never written again, so two open devices do
  not answer each other. The web scrolls the document to the row (`chat-scroll.web.ts`, each row has an
  id); the phone list goes to the row's index until it has measured it, then to its offset
  (`lib/chat-feed-placer.ts`, cell frames from the list's `CellRendererComponent`). A worker's page
  keeps its position on the web only, in that tab.
- `chat_reads` (`0036_chat_reads`: chat, user, `seen_seq`, cascading with the chat) keeps how far each
  person has read each chat: reading a chat page moves it to its newest message (never back), but
  not a read the page makes while it is not in front (`?seen=0`: a hidden tab, or the phone app in
  the background, where react-query's focus follows `AppState`, `lib/app-focus.ts`). The migration
  marked every existing chat read for its starter, the people added and, for a chat shared with the
  organization, every member. Each listed chat carries `activity` (its newest message and its newest
  person's message, found per chat through the `(chat, seq)` index): `unread` when a reply lies past
  what this person has read, whatever was written after it, even while the agent or its workers still run (Less,
  2026-12-28: "if there is a new message we should see a white bullet"); else `working` while that person's
  message has no reply answering it (`answered_by`, or a reply whose `reply_to` names it) and is under
  130 minutes old, counted from Try again too (it moves `updated_at`), so a message the box never got
  does not look busy forever (the box's 2-hour cap plus its 10 minutes of save retries); else null. Reading a chat page also updates
  that chat's `activity` in the cached list at once. The list shows `working` as a gray dot that pulses in opacity only, and
  `unread` as a still white dot (not for the chat open on screen). A section's heading shows one dot at most, never a count (Less,
  2026-12-28): white when it is folded over an unread chat, else gray while one of its chats works. The list re-reads as soon as the live
  stream says a chat changed (see Live notices from api.metro.box), once more when an open chat's reply
  is saved, and every minute as a safety net; with no live stream it re-reads every 10 s while a chat
  is working, else every 30 s.
- **A person can mark a chat as unread, and as read** (Less, 2026-12-18: "similar than on stage.box";
  `0071_chat_marked_unread` adds `chat_reads.unread`): `PUT /api/chats/<id>/unread` sets the mark for
  the caller alone and `DELETE` clears it and moves `seen_seq` to the newest message (`markChat` in
  `chats/write.ts`; anyone who can open the chat, 404 otherwise). A marked chat's `activity` is
  `unread` whatever its newest message is (it wins over `working`), and any read that counts as seen
  clears the mark (`markSeen`). On the page it is one entry of the chat's menu, Mark as unread or
  Mark as read (the chat list's right click or long press and the chat's three dots,
  `useChatActions`), and Mark as unread in a message's menu (`MarkUnreadContext`, only on the
  members' chat page, never on a shared or public one). There is no mark per message: the message
  entry marks its chat. **The chat on screen stays unread until the person leaves it**
  (`lib/kept-unread.ts`: one chat id in memory; while held the page reads with `seen=0` and the list
  shows its dot even though it is selected; leaving the chat, sending a message in it or marking it
  as read lets go). **The chat page re-reads on open** when its cached copy is older than 5 s or was
  marked (`refetchOnMount` on `useChatQuery`, and `readAgain` makes a marked chat's copy stale):
  until then a chat opened for under 10 s from the cache was never read, so its dot came back.
- The list answers 200 chats at most, the person's pinned ones first, so a pin never falls off. The
  search (Jump) finds the older ones too, from `GET /api/chats/titles`: the same chats for the same
  person, titles and no messages, 5,000 at most. Titles are sealed, so the page matches them, never
  the database. A chat page answers its last 500 messages, newest first within 4 MiB of sealed bodies (the newest
  message always), so one read stays bounded. A person starts at most 5,000 chats per organization
  (409 after). A new message is taken while the agent answers (see Reply now, post later); it is refused with 409 only when 21 messages from people already follow the newest reply
  (`WAITING_MAX`: one answered and `CHAT_QUEUE_MAX`, 20, waiting on the box; checked inside the
  insert's transaction, so two posts racing for the last place cannot both land). A title that
  cannot be opened reads `This title could not be read.`, never an empty title.

## Who sees what

- A chat is visible to its starter, the people they added (members of the organization only, 50 at
  most) and, when `shared` is `organization`, every member. Everyone who sees a chat can pin it,
  and writes in it unless they were added as read only (next section). Only the starter or an admin of the organization changes it (title, sharing,
  people) or deletes it, and an admin only sees the private chats of others it was added to.
  A person who left the organization never blocks a change of people or sharing: the next change
  drops them from the chat, while adding anyone outside the organization is still a 400.
- Every read checks the token's organization; a chat of another organization, or one not shared
  with you, is a 404, never a 403 (no existence oracle).

## Read only, guests and the public link (2026-12-17)

Less: "share a chat to any email (without adding the member to the org)", "just as read only or read
and write", "make a chat public, but this is only read only access never write for public", "we need
to make sure everything is secure". A guest who writes needs a box on beta.381 or later (see A
guest who writes, below).

- **Access per person** (`chat_members.access`, `read` or `write`, migration `0065`): a person
  added to a private chat reads only or also writes. `PATCH /api/chats/<id> {members, readers}`
  sets both (`readers` is the part of `members` that only reads); `members` alone keeps who reads
  only, so an older page changes nothing. The starter always writes, and so does everyone in a chat
  open to the whole organization. A read-only person sends no message, stops nothing, answers no
  approval and changes no project, status or label (`writable` in `chats/read.ts`, 403 `You can
  read this chat, not write in it.`), and **gets no ticket that writes** (`ticket: ''`): every read
  of the chat answers a read-only `watch` ticket instead, with which the page reads the live reply
  and the files on the agent's server and nothing else (see A person who only reads watches,
  below). A change of access leaves one line in the chat (`{kind: 'access', readers, writers}`).
- **Only an admin of the organization shares a chat outside it** (`canShareOutside`; a `guests` or
  `public` field from anyone else is a 403, even from the chat's starter). The chat answers
  `share: true` to an admin only, and only then the Share dialog offers an email address and the
  public link.
- **Access can be mixed, and the highest one counts** (Less: "link is public but only 1 role and 2
  member and 1 external user can edit"). A person's access is the highest of: the organization's
  (`chats.org_access`, `read` or `write`, which counts only while `shared` is `organization`;
  `PATCH … {shared, orgAccess}`), their own seat, and the seat of every role they hold
  (`chat_roles`, `PATCH … {roles: [{id, access}]}`, 20 at most, `CHAT_ROLES_MAX`). The starter
  always writes. A role must be a role of the organization and not the built-in Everyone (use the
  organization's access); a deleted role, or a person who leaves it, loses the access at once
  (`reachIn` in `db/chat-seats.ts`, read on every request). Seats stay when the organization gets
  access, so taking it back restores nobody by surprise and removes nobody. Each change leaves one
  line in the chat (`{kind: 'roles', readers, writers, removed}` with role names, `{kind: 'shared',
  shared, access?}`). Outsiders never see a role. A page that sends no `roles` or `orgAccess`
  changes neither, and the chat answers `roles` only from an api that knows them (`roleSharing` on
  the page, which hides roles and the organization's Can read otherwise).
- **A guest is a `chat_members` row with `guest = true`** (20 per chat, `CHAT_GUESTS_MAX`), added
  by email (`PATCH … {guests: [{email, access}]}`, `chats/sharing.ts`). The address gets a user row
  the way a new member's does (`userForEmail`), so only a sign-in that proves that exact address
  (Google or Microsoft, `linkIdentity`) becomes that guest. Metro sends no email: the admin sends
  the link. An address already in the organization is refused (add them as a member instead). The
  guest's name and picture are hidden from the chat until they sign in after being added.
- **A guest never gets a token of the organization.** They sign in with no organization (`letIn`
  lets in someone who is a guest somewhere, checked again at every refresh, so a removed guest is
  out at the next one), and every organization route still answers them 401. They read through
  `GET /api/shared/chats/<id>` only, which looks up their own guest seat on that one chat. A guest
  who is an admin of another organization is still only a guest here. Their page has no email of
  anyone, no cost, no models, no project, status or label, no line about what changed (those name
  members and labels), no member or guest list (`people` holds only who wrote, who is mentioned and
  the guest) and, for a guest who only reads, no ticket that writes, only a `watch` ticket and the
  agent's server address (see A person who only reads watches, below);
  reading writes nothing to the database. Giving a guest an organization token with a new role was rejected: an older box reads
  an unknown role as a member.
- **The public link** (`chats.public`, `PATCH … {public}`): `GET /api/shared/chats/<id>` with no
  sign-in answers the messages, the tool calls with their inputs and results (Less: "Everything")
  and the names and pictures of the people who wrote, never an email, a member, a guest, a cost or
  a label. **Nothing is ever written through it**: the only routes that take a body under
  `/api/shared` need a sign-in and a guest seat that writes, and answer everyone else 401 or 404. The page is
  kept 3 seconds in memory per chat (500 chats at most) so many readers cost one read, and
  `chats.public` is read again on every request, so switching it off closes the link at once. A
  chat that is not public and a chat that does not exist answer the same 404. Signed-out reads are
  capped at 100 a second for the whole process (`OPEN_READS_PER_SECOND`, a 429 past it), counted
  before any database read, so a flood of made-up addresses cannot use up the database's 25
  connections; a signed-in read is never counted.
- **One address for both**: `https://metro.box/#/c/<chat id>` (`sharedChatHash`; `c` cannot be an
  organization slug). The page (`discussions/SharedChatPage.tsx`, drawn from the app root before
  the login and the organization gate) shows the messages with one line under them saying why
  nobody writes there (a guest who writes gets a composer instead, see below), asks a signed-out
  person to sign in when the chat is not public, and sends a
  member who can open the chat to it inside their organization (`{member: true}`). It reads no
  organization API: connector names, models, files and approvals are off (`outside` on
  `ChatBoxContext`). A guest with no organization also finds their chats under the Name your
  organization card (`GET /api/shared/chats`).
- **A public reader sees each file as a still file card** (owner's call, 2026-12-20: a calm file
  card only; no ticket for the public link, and the public page never shows the agent's server
  address): the public page gets no way to read the agent's server, so an image, a video or any
  other file is the file card a non-image file already uses (its name and "PNG · 4.0 MB"), disabled, with no
  read, no spinner and no retry, never an image tile that fails into "Could not load this image"
  (`readsFiles` in `chat-file-read.ts`, `FileView`). The same card shows wherever the page has no
  server to read files from (no `host` in `ChatFileContext`, and the box's version is not still
  loading): a guest page without the server's address, an agent with no server, a reader whose box
  is too old for a watch ticket or refused it. A page that reads from the server keeps the image
  tile, its placeholder while the version loads, and the broken tile after a read that failed.
- **A guest who writes** (Less, 2026-12-17: "Yes I want it"; a guest seat with `access = 'write'`,
  set in the Share dialog like any level). What it opens, and nothing more:
  - **Three routes on api.metro.box**, for a signed-in caller with a guest seat that writes on
    that chat (anyone without a guest seat 404, signed out 401): `POST /api/shared/chats/<id>/messages`,
    `POST /api/shared/chats/<id>/messages/<message>/ticket` (Try again, **only on the guest's own
    message**, 403 otherwise) and `POST /api/shared/chats/<id>/ticket` (a view ticket). They run
    the members' own code (`postMessage`, `retryTicket`, `watchTicket`) with a guest caller. A
    guest who only reads gets 403 on the first two and `{ticket: '', watch}` from the third.
    `GET /api/shared/chats/<id>` then also answers a view ticket and the agent's server address
    (`agent.host`); a guest who only reads gets the address and a `watch` ticket instead.
  - **A guest sends text only**: files are a 400 (`A guest sends text only, no files.`), the model
    choice is dropped, no mention is resolved (a guest gets no list of people) and a guest's
    message is never an aside between people.
  - **The ticket says who it is** (`@metro-labs/http/chat-ticket`): `guest` (the holder is a
    guest) and `aguest` (the message's author is a guest, which differs when a member presses Try
    again on a guest's message). A guest ticket is never `admin`.
  - **The box lets a guest in only with a guest ticket** (`ChatGate.caller` and `check` in
    `chat/tickets.ts`): a bearer of another organization, or of none, is still the 403 of
    `installBearerSessions`, and only the chat routes then ask the `outsider` seam (boot:
    `bearerSession` without the organization check) who signed in; that caller passes only when
    the ticket carries `guest`, and every other check of a ticket (organization, server, chat,
    bearer's user, text, single use) still applies. A box before beta.381 answers a guest 403.
  - **A guest never answers an approval** (403 `Only a member of the organization answers an
    approval.` on both answer routes) and cannot reach `/api/approvals`. A permission prompt asked
    for a guest's message has no asker (`proc.outsiders`, `noteAsk` in `chat/askers.ts`), so any
    member with a ticket of the chat answers it; the page shows a guest "Only a member of the
    organization can answer this." and shows members the buttons (`onlyAnswerer`). **A connector
    Ask caused by a guest's message can be approved by nobody** (it belongs to its
    asker, who cannot reach the box's approvals) and expires: a member asks the agent for it
    themselves.
  - **The effort and model headers of a guest ticket are dropped** on the box (`start` in
    `chat/api.ts`), and the sender reaches `metro chat` as `{name, email, guest: true}`: the
    message's tag says `role="guest"` and the chat rules tell the agent what a guest is (an
    outsider invited to this chat only, never shown anything else of the organization, never an
    approver).
  - **What the agent may use for a guest's message is the built-in Everyone role** (Less: the
    same as a member). On mcp.metro.box and gateway.metro.box an asker who is not a member counts
    with Everyone's grants only when they hold a guest seat that writes in a chat of that
    organization (`writingGuests` in `@metro-labs/connectors/db/asker-access`); any other
    non-member still allows nothing, and a failed read of the seats allows nothing.
  - **The page** (`SharedConversation.tsx`): the conversation with a composer, the live reply,
    Stop and Try again; no files, no skills, no mentions, no model or effort control, no approval
    buttons and no read of the box's approvals. The composer opens only when the box's open
    `/api/mode` says beta.381 or later (`guestGate` in `lib/shared-chat.ts`); an older box shows
    "The agent needs an update before a guest can write here. Tell the person who invited you.",
    a box that does not answer "The agent cannot answer right now. Try again later.". The client
    sends a guest's send, retry and ticket calls to `/api/shared/chats/<id>/…` (`chatUrl` in
    `api/chats.ts`, filled by `fetchSharedChat`).
  - **What a guest who writes can do**: drive the chat's own session on the agent's server, like
    any member who writes, and spend the organization's model usage. Only an admin gives that.
- **A person who only reads watches** (2026-12-20, a box on beta.402 or later): a member or a
  guest who only reads sees the chat's images and files and the live reply, and still changes
  nothing.
  - **api.metro.box** answers `ticket: ''` and `watch: '<watch ticket>'` to such a reader wherever a
    writer gets a view ticket (`pageTickets` in `chats/model.ts`): the full read, the `same` answer
    of `?known=`, `POST /api/chats/<id>/ticket`, the guest's page and its `/ticket`. A writer gets
    no `watch`. The public link gets neither: nobody signed in, so nobody to bind a ticket to. A
    watch ticket names the same organization, agent, chat and person as a view ticket (and `guest`
    for a guest).
  - **The box** refuses a watch ticket by default: `ChatGate.check` answers 403 `You can read this
    chat, not write in it.`, so every route that writes (`POST /api/chat/turns`, a turn's `stop` and
    `answer`, `/api/chat/live/stop` and `/answer`, the file upload) refuses it, and nothing reaches
    the session. Only the reading routes call `ChatGate.read`, which takes any act: a turn's
    `events` and `stream`, `/api/chat/live`, `/api/chat/live/stream` and `GET /api/chat/files/<chat
    id>/<file id>`. Every other check of a ticket still applies, and a guest's watch ticket still
    needs `guest`. A box before beta.402 does not know the act and refuses it like any ticket it
    cannot read (403).
  - **The page** reads with it only when the person only reads, the chat answered a `watch`, and
    the box's open `/api/mode` says it is live on `CHAT_WATCH_SINCE` (`0.1.0-beta.402`) or later, or
    gives no version (`useWatching` in `lib/chat-watch.ts`). It reads the files and images, the live
    reply and the live post, and never sends, stops, answers, uploads or tries again (`WATCH_API`,
    `READ_ONLY_ACTIONS`); where a writer gets approval buttons, a reader reads "You can read this
    chat. Only people who write in it answer.". A reply shows only once the box says it runs. While
    the box's version loads, a file keeps its placeholder. A refusal gets one fresh watch ticket from
    metro.box; a second refusal within a minute marks that box refused for the life of the page
    (`refuseWatch`), and the chat stays as it was before: no error and no retry loop. An older
    api.metro.box answers no `watch`, which reads as none.
- **Not built**: files from a guest, and a member approving a connector Ask made for a guest.

## Chat tickets (`@metro-labs/http/chat-ticket`)

- RS256 with Metro's sign-in key (`METRO_AUTH_SIGNING_KEY`), so a box verifies them with the key set
  it already keeps for sign-in. Header `typ: metro-chat`, `aud: metro-chat`: a chat ticket never
  passes as a sign-in token (those need `typ: JWT` and a `sid`), and a sign-in token never passes
  as a ticket.
- Claims: organization, agent row id, chat, user, the sender's name and email (`email`, absent when
  unknown; a box drops a value that is not an address), `admin` (only when the sender is an admin of
  the organization), `guest` and `aguest` (only for a guest of the chat, see A guest who writes),
  `act`, a `jti`. A send ticket made by Try
  again carries the author's name and email, not those of who pressed it, and the author's user id
  as `author` (2026-12-04; absent when it is the user, and a box reads a ticket without it as the
  user's), which ties the message's connector approvals to that person.
  - **send** (2 minutes): also the message id, the SHA-256 of its text and, when the message has
    files, `files` (each file's id, name, type and size, so the box takes exactly those bytes); a
    send ticket with files lives 15 minutes, so the uploads have time. A ticket string is at most
    8,192 characters. `ctx` (optional) is the SHA-256 of what people said to each other before
    the message, see Mentions and words between people. The box refuses another
    text, another person (the bearer's `sub` must match), another agent (its enrolled server id),
    another organization (`.owner`), and a ticket already used (`jti` kept until it expires).
  - **view** (2 minutes): reading a live reply, stopping it, answering its approvals. The page gets
    a fresh one with every read of the chat, when the person writes in it.
  - **watch** (2 minutes, 2026-12-20): reading only, for a person or guest who only reads: a live
    reply, the live view and the files, never a message, a digest or files in the ticket. Every route
    that writes refuses it with 403 `You can read this chat, not write in it.`; a box before beta.402
    refuses it like any ticket it cannot read. A reader gets one instead of a view ticket with every
    read of the chat (see A person who only reads watches).
  - **ephemeral** (15 minutes, 2026-12-26): sends, reads, stops and closes one private chat (see Private
    chats that leave no history).
- Refusals are 403, never 401, so a stale ticket never signs the page out.

## The turn on the box (`apps/daemon/src/chat/`)

- `POST /api/chat/turns {ticket, text}` hands the message to the chat's **live session**, a `metro chat`
  process run as the agent (`claude/chat-process.ts`: `metroCli(['chat'])` through `asAgent`, in a
  memory scope of its own with the session's limit, never a share of it), started for it when the chat has none:
  `{t: 'turn', id, prompt, from, resume, files?, missing?}` on its stdin (later messages of the same
  session come as the same line without `resume`), and JSON lines from its stdout, each tagged with
  the reply it belongs to (`r`, see Reply now, post later). The text may be empty only when the ticket
  has files. **Files never hold a turn back**: it
  starts with the files that arrived and names the others as missing (see Files), since a message that
  never starts is never answered and a reload loses the bytes. A reply runs 8 hours at most (24 in Persistent mode). In a shared chat
  the prompt starts with `<name>: `. **A box that expects an agent user and has none refuses (503)**,
  so a chat never runs as `metro`. The ticket's `jti` is spent only once the turn started or the
  message waits, so a 409 or 429 leaves the same ticket usable.
- **Ending a session ends its processes.** `metro chat` reports `{t: 'pid', pid, group}` (its own pid,
  then the runner's process group). Stop writes `{t: 'stop'}`; a reply still running 15 s after a stop
  or at the 2-hour cap gets its session SIGTERM, and so does a session still there 15 s after it was
  told to end, then SIGKILL every 15 s until it exits, sent with `kill` run as the
  agent (`signalChatTurn`; the daemon, as `metro`, cannot signal the agent's processes itself, and a
  signal to `sudo` is no reliable way to reach them). `metro chat` forwards SIGTERM to the
  runner's group and kills the group 10 s later. **A chat keeps its session until the process really
  exits**: a failed signal is logged and never ends a reply, and a message sent to a session that is
  ending waits for the exit, then starts a new one, so the next message never resumes the same
  conversation beside a process that still runs.
- **A reply is saved as soon as its `done` line arrives**, after the lines before it (a file copy in
  progress included), while the session lives on for its workers. When the process exits, what it
  left open ends: a reply as stopped (after a stop or an end) or as an error, a post with something
  in it as stopped, an empty post not at all. When something still holds the pipe 15 s after the
  exit, the runner's group gets SIGKILL first. The runner itself exits only once its stdout is empty
  (`exitFlushed`).
- The chat's MCP side session is never closed to make room or for idleness while one of its requests
  runs (a `tool_call` can take 120 s), so a client re-initializing in a loop cannot cut it.
- **Output is read in lines of at most 1 MiB, split on `\n` only** (`chat/lines.ts`): a longer line
  is dropped and logged by its size, never buffered whole, and U+2028 inside a line stays text. A
  part the daemon cannot read still holds its index as an empty text part (`turnEventOf`), so the
  parts after it are not lost.
- **The SDK session id of each chat lives in Metro**, in `chats.session` (2026-12-14, step 6 of
  `docs/SESSIONS-IN-DB.md`; `chat/sessions.ts`), so the next message resumes it on this box or on a
  new one. Before a chat's first turn since the daemon started, the box reads it with the signed
  `POST /api/agents/chats/session/read` and keeps it in memory (no file, no cap: only the chats used
  since boot); a chat that starts a new session saves it at once with `POST /api/agents/chats/session`,
  and one that failed is saved again before the chat's next message. **A read that fails refuses the
  message** (503, `Metro could not read this chat's session from api.metro.box. Try again.`, before the
  ticket is spent, so the same message can be sent again): it never starts a fresh session in place of
  the one Metro holds. A session Metro does not hold whole is not resumed (`stage`, then `kept`): the
  chat goes on in a fresh session instead of failing on every message. **A stage that fails refuses
  the message** when the transcript is not on the box (2026-12-16, `chat-session.ts`): Metro
  unreachable must never start a fresh session in place of the one it holds, so the reply ends with
  an error asking to send it again.
- **A model switch keeps the whole conversation** (2026-12-22, `chats.sessions`): a chat keeps one
  session per runtime (Claude Code, Codex, `agy`), and the one it leaves remembers the first message
  it did not see. Coming back to a runtime resumes its own session with the messages exchanged
  elsewhere added as missed; a runtime the chat never used starts from the whole visible chat (the
  newest messages within 200,000 characters, with tool calls). When Metro cannot read those
  messages after five tries over 15 seconds, the message is refused with a note to send it again,
  never answered without them. Details: `docs/rules/SDK-RUNNER.md`, A chat keeps a session on each
  runtime.
- **The old `<agents dir>/chat-sessions.json` is moved to Metro once** (`chat/sessions-move.ts`, at
  boot, in the background, one chat every 2 s so it never spends the agent's signed requests): for
  each entry Metro is read, an entry Metro has none for is saved, a chat Metro no longer has (404) is
  dropped, and once every entry is confirmed the file is removed (a regular file only, `lstat`, never
  through a link). Until then a chat whose session Metro lacks resumes the file's entry and saves it.
  Any failure keeps the file for the next start, with one warning that counts, never names. Its
  `hidden` list went with the box's session listings: **the box lists no session and serves no
  transcript** (`/api/claude/sessions…` answers 404, except the `.metro` import's admin-only `PUT`);
  the page reads them from api.metro.box, where a chat's sessions go only to the chat's readers.
- **An approval a chat causes waits on metro.box only**: the chat's link to the daemon (its
  in-process `metro` server's client, and the `/<skill>` loader's) sends `x-metro-chat: 1` and always
  gets a side session, never the agent's slot, whatever the runner is doing. A connector approval
  its `tool_call` causes, and a video it asks for, are listed on `GET /api/approvals` but
  posted in no chat network and never told to the agent's own session (see
  `docs/rules/TOOL-POLICIES.md`).
- **The agent asks a person a question with Claude Code's own `AskUserQuestion`** (Less, 2026-12-18:
  "same experience than claude code extension"; main thread of a live chat only). It is an approval
  part that also carries `questions` (1 to 4, each with a text, a short header, 2 to 4 options and
  whether several count; `@metro-labs/core/chat-question`, one parser for the runner, the daemon,
  the api and the page) and, once answered, `answers` (question text to answer). So the asker rule,
  the 30 minute wait, Stop and the saved reply are the approvals', and an older page or api reads it
  as a plain approval. **The runner** (`chat-asks.ts`) refuses at once, with words the agent can act
  on, a question from a worker and one Metro cannot show (not 1 to 4 different questions, not 2 to 4
  different options, a text over its limit), never shows the tool call itself, and answers the SDK
  with the tool's own input plus `answers` (measured 2026-12-18 on SDK 0.3.287: `canUseTool` gets
  the tool in `auto` and in `bypassPermissions`, and the model then reads `The user answered: …`).
  Answers count only when every question asked has one; a skip, missing answers, a stop or 30 quiet
  minutes deny the tool with `The person did not answer this question…`. A session nobody watches
  (`live` false) keeps the tool off. **`/answer` takes `{approval, allow, answers?}`**: the daemon
  checks only the shape (1 to 4 entries, a short text each, 400 otherwise) and the asker; the runner
  keeps only the answers to the questions it asked. A guest never answers one (the approval rule),
  and `CHAT_RULES` tells the agent to ask a guest in plain text. **On the page** the waiting
  question is a card above the composer (`QuestionCard.tsx`, logic in `lib/chat-question.ts`):
  options as radios or checkboxes with their descriptions, Something else for a typed answer, one
  tab per question when there are several, Back, Next and Submit, and a cross that skips. One
  question with one choice answers at the first click. Whoever may not answer sees it read only with
  the sentence that says who can. In the feed it is each question with its answer under it, or
  `Waiting for an answer.`, `Not answered.`, `No answer was given.`.
- **An approval a chat asks for is the asker's only** (Less, 2026-12-04; a connector's
  and a video's alike): it is listed, answered and notified only for the person whose message the
  call works for,
  never for other members or admins (404 `no such approval`, as for an unknown id). `metro chat`
  names the message for each metro tool call (`{t: 'call', id, of}`, keyed by Claude Code's tool use
  id; workers, resumed workers and posts included), the box turns it into that message's author (the
  send ticket's `author`, which Try again keeps), and mcp.metro.box notifies only them. When Metro
  cannot tell who it is (or a call works for two people), it is shown to nobody and the expiry
  denies it. Details in `docs/rules/TOOL-POLICIES.md`.
- **The people a chat call works for go to mcp.metro.box on every forwarded tool** (2026-12-09,
  step 5 of `docs/ROLES-AND-ACCESS.md`): `tool_search`, `skill`, `skill_file`, `memory` and any other
  tool mcp.metro.box marks to forward carry `_meta["box.metro/chat"] = {users}` from a chat's
  session, as `tool_call` already did, so the server applies those people's grants; the agent's own
  session never sends it. A `/<skill>` Metro loads for a person names that person too: `metro chat`
  writes a `{t: 'call'}` line for its own `skill` call under a tool use id of its own
  (`metro_skill_<id>`, `personLoader` in `chat-skill-load.ts`). An empty list means Metro could not
  tell who asked.
- **A chat's model requests name its people** (2026-12-09): the first turn line carries the chat id
  (`chat`), `metro chat` adds `x-metro-chat: <chat id>` to `ANTHROPIC_CUSTOM_HEADERS` for the whole
  session, and the box's gateway relay (`chatHeaders` in `gateway/relay.ts`) drops any client-sent
  `x-metro-chat-users`, passes `x-metro-chat` on only when it is a valid chat id (the gateway
  records the call under it, see Workers), and sends `x-metro-chat-users: <id>,<id>` to
  gateway.metro.box: the authors
  of the messages the chat's session works on now (its running replies, the replies whose workers
  still run, and its last message; `askersOf` in `chat/turns.ts`, 20 at most). A request that names
  no chat, or a chat with no session on the box, carries none, as for the agent's own session.
- **What stays visible in a shared chat**: only the card and the answer are private. The tool row in
  the reply or post still shows every chat member the `tool_call` (or `send`) arguments and its
  `needs_approval` answer with the approval id and link, and so does the worker page for a worker's
  call; the link answers `no such approval` to anyone but the asker.
- Live state lives in memory only (`chat/turn.ts`): the parts, the last 4,000 events, the result,
  and whether api.metro.box took the reply (`delivery`: `pending`, `saved`, `failed`). **Saving is
  retried for 10 minutes** with a pause from 3 s doubling to 60 s; a refusal that cannot change (a 4xx
  other than 401, 408, 425 and 429) is not retried. A reply stays while it is being saved and 10
  minutes after. **The same message sent again while its reply is kept is saved again, never run
  again.** After a box restart the reply is started again by
  itself (**Goes on by itself** below); Try again asks api.metro.box for a new send ticket for the
  same message.
- `POST /api/chat/turns/<message>/events {ticket, after}` waits up to 25 s for something new and
  answers the events after `after`, or a snapshot of the parts when `after` is older than what is
  kept, or at once with a snapshot when `after` is past the newest event (the page's first read uses
  that, see Reply now, post later). The answer of a finished reply says the `tokens` it used, when they
  were counted. `/stop` and `/answer {approval, allow, answers?}` write to the
  process.
- **The same reads as Server-Sent Events** (2026-12-18, `chat/stream.ts`, `ChatStreams`):
  `POST /api/chat/turns/<message>/stream {ticket, after}` and `POST /api/chat/live/stream {ticket,
  after}` check the bearer, the ticket and the chat exactly like `…/events` and `/api/chat/live`
  (every refusal is a plain JSON answer with its status: 401 without a sign-in, 403 for a ticket, 404
  for no reply, 429 when 100 streams are open on the box), then answer `text/event-stream`. **The
  ticket goes in the body, never in the url**: a query string is logged (and Tailscale Funnel, the public address
  until 2026-12-18, stripped it on an upgrade). The stream runs the long poll's own wait in a loop (`watch` and `watchLive`, the same
  40 ms gathering) and writes each view that changed as one event, `id: <seq>` then `data: <the same
  JSON the long poll answers>`; a quiet 15 s sends the comment `: beat`, and `: open` comes at once.
  A turn's stream ends after the view that is done and saved (or failed); both end when the ticket
  expires, at least 25 s after they opened (as long as a long poll held a ticket), and when the page
  goes. The page opens again with `after` set to the last id it read. An error once the stream runs is
  one `event: failure` with `{status, error}`, which the page reads as that status. A write to a page
  that left is dropped, never thrown (`openEventStream` in `@metro-labs/http/event-stream`). The long
  poll routes stay for pages that do not stream.
- The reply that is saved is fitted to 400,000 UTF-8 bytes (tool output shrinks first), under the
  seal limit and the agent route's body limit. The daemon never logs a reply or the process's
  stderr, only its own `metro chat:` lines.

## The model switch line (2026-12-16)

- **The feed says when the model changed** (Less): above the first message sent with another model (another model id, never another name: two
  people can see different names for one model, and a member who cannot read the model list sees
  its id),
  one line drawn like a field change (Less, 2026-12-18: the picture and name of the person whose
  message changed it, the time, then in gray "changed the model from <logo> <name> to <logo>
  <name>"; `modelSwitches` in
  `lib/chat-order.ts`, `ModelSwitchLine.tsx`, drawn with `EventLine`; read aloud as "<person>
  changed the model from <name> to <name>"). The logo is the model maker's when the page knows it, else the provider's, as in the
  composer (`modelSite`): the provider is the one sent with the message (`provider` on the sent
  model, optional, a short lowercase id), else, for an older message, the one that answered that
  model in this chat (`modelProviders`), else the provider of the organization's connection whose
  own model list holds that id (`useListedProvider`, asked only for a model nothing else places;
  the logo's room is kept while it loads, so the name never moves). A change is always between two messages, never inside a reply:
  the box applies a choice only before it hands a message to the session.
- The id and the name are the ones the composer showed when the message was sent (`useSentModel` in
  `ModelPicker.tsx`: the pick, else the route's own model, with its provider and account), sent with the message (`model` on
  `POST /api/chats` and `POST /api/chats/<id>/messages`) and kept in its sealed body, so no
  migration. A message with no model (every message from before, an id that is not a model id, a
  name that is not text, is longer than 128 characters or holds a control or hidden direction
  character) makes no line, and neither does the first named message of a chat. It is what the person saw, not a
  record of what ran: on an agent's server older than the release of 2026-12-16 a message sent
  while workers still ran was answered by the earlier model until that work ended (Less, the same
  day, on Emma: he switched model with a worker running and the old model went on answering).

## Which model answered a reply (2026-12-19)

- **Under a reply that another model answered, the feed says so** (Less, 2026-12-19: on Emma the
  composer showed "GPT-6.3-Astra (default)", both Astra accounts were held, the route's backup
  Claude Opus 5.5 answered every request, and nothing on the chat page said it, so he thought his
  choice was ignored). One quiet line in the reply's `note` slot, always visible, in gray at `sm`
  (`AnsweredLine.tsx`, words in `answeredWords` in `lib/chat-answered.ts`):
  `Answered by Claude Opus 5.5 instead of GPT-6.3-Astra.` when no reason is known, else the reason
  (Less, 2026-12-19, the same day: "give the reason and, when known, until when"):
  `Answered by Claude Opus 5.5 because GPT-6.3-Astra was at its limit until Mon 21 Dec, 09:00.`
  when every call of the reply skipped the model sent with because a usage window was above 95% or
  it rested after a 402 or 429 (kind `limit`, see Held models below), without `until …` when the
  hold named no time or when the model only answered 429 inside that reply's time, and
  `Answered by Claude Opus 5.5 because the account of GPT-6.3-Astra needed a new sign-in.` when it
  was skipped because its account's token was refused (kind `sign-in`). A hold of any other kind
  (`error`) keeps `instead of`. The time is the browser's own, the time alone when it falls on the
  reply's day, else a short weekday, day, month and time (`dayTimeOf` in `lib/chat-words.ts`, next to
  the feed's `timeOf`). `Partly answered by …` when the model sent with also answered part of it.
  Several other models are joined with commas and "and", each name once (two model ids shown by the
  same name read as one).
- **Only a reply** (an assistant message with `reply_to`) that ended `done`, whose message carries a
  model (`model` on the message, see The model switch line), and only when a main thread call of that
  reply answered with another model id. Never a post, a stopped or failed reply, a worker (its calls
  are left out, so a worker that asked for its own model, or the route's worker models, never makes
  the line), a compaction or a chore. A chat pick never hands over, so in practice it is the route's
  default walking to a backup, or a route changed between the message and its answer.
- **Names**: the model sent with keeps the name the composer showed. The other model takes the name
  from the model list of the account its calls went through (`nameIn`, the composer's own), else
  the name a message of this chat was sent with (`modelNames`), else its id; a name that reads like
  the model sent with is shown by its id. While a list loads, the line is a placeholder shaped like
  its words (`SkeletonText` with the words as `sample`), then the words show once.
- **The data** (`replyModels` on the chat read, `[{message, used: [{model, connection}], limited:
  [model], held: [{model, until, kind}]}]`, part of the read's `rev`, none for a guest or the public
  link): nothing links a
  `model_calls` row to a message, so api.metro.box gives each reply its own time (`replyWindows` in
  `apps/api/src/chats/reply-models.ts`): from its person's message, or from the assistant message
  kept before it when that came later (a reply or a post), to the moment the reply was kept, in the
  order replies were kept. A turn runs only after its message was kept and ends before its reply is
  kept, a chat's main thread is one conversation, and the gateway's `at` is the end of each attempt,
  read on the same server's clock as the messages' `at`. `replyModels` in
  `@metro-labs/connectors/db/model-calls` reads the distinct model, account and outcome of the
  chat's main thread calls (`worker` null, lane and kind `main`) that answered (`ok`) or answered
  429, bucketed by those times with `width_bucket`, for the 200 newest replies at most. **A reply
  gets its models only 10 s after it was kept** (`REPLY_SETTLE_MS`): gateway.metro.box writes its
  rows every 2 s, so an earlier read could miss the last calls and the line could change. While the
  newest reply is younger than 20 s and has no models yet, the page asks every 4 s
  (`replySettling`), so the line shows about 10 s after the reply and never changes afterwards.
- **Held models**: a held model is skipped with no row of its own, so gateway.metro.box writes on
  every attempt of a request the models of the chain it skipped as held (`held` on `model_calls`,
  see `docs/rules/MODELS.md`, Fallback models): model, account, `until` (epoch ms, or null when the
  hold names no time) and `kind`. `replyHolds` reads the distinct lists of the same main thread
  calls per reply time (a call from an older gateway has none and is left out; a read that reaches
  its 2,000 lists answers none rather than a part), and `gathered` names a model in `held` only when
  every list of that reply holds it: with, from each call, the account that comes back first, and
  of those the latest time, so a 60 s rest renewed during a long reply shows the last one, and the
  kind that goes with it (a tie in time goes to `sign-in`, then `limit`, then `error`, so the answer
  never depends on the order the rows come back). The page reads `held` for the model the message was sent with only.
- **Older and newer**: the field is added, `limited` is unchanged, so an older page ignores `held`
  and says what it said before; a newer page reading an older api.metro.box gets no `held` (read as
  none) and falls back to `limited`. Calls written before the gateway knew `held` give no reason.
- **Not covered**: calls of a turn whose reply was never kept fall into no reply, or into the next
  reply only when its message came before they ended; an older api.metro.box sends no
  `replyModels`, and the page then shows nothing. A failed read only logs and answers none. A model
  held for only some calls of the reply gives no reason; and the reset a hold names is the one the
  gateway machine that answered knew (each of its two machines keeps its own holds).

## Tool calls in a row (2026-12-16)

- **Two or more tool calls with nothing between them draw as one line** (Less chose "Closed" after
  a run ends and "Current step only" while it runs; `replyItems` in `lib/chat-tool-runs.ts`,
  `ReplyParts`, `ToolRun` and `StepLine` in `ChatParts.tsx`). The line has no box: a chevron and
  what was done, in the order it first happened (`runWords`: "Searched the web 2 times, ran 7
  commands, wrote 1 file", "Used Notion 3 times" with the connector's name, "Loaded 2 skills"),
  then `· 1 failed` when a step failed, which is never cut. While the names of the organization's
  connectors load, a run that holds a connector call shows a placeholder, never the connector key.
- **Closed by default in a chat.** While the reply is live, the step still running shows under the
  line (the last one, `currentStep`), with the pulsing mark and, only when the step carries its own
  start (`since`, worker steps today), how long it has run. A main thread step carries no start, so
  it shows no time: the page never counts from when it first saw the step.
- **Opened, it is a plain list**: one line per step, what it did (`stepVerb`: Ran, Read, Wrote,
  Edited, Searched the files, Searched the web, Opened, Looked up tools, Loaded) and its command,
  file or query; a connector call keeps its logo, its name and its tool. Only a failed, stopped or
  running step has a mark. A click on a step shows its input and its result. **A skill step links
  to the skill's page** (Less, 2026-12-19; `skillStepPage` in `lib/skill-links.ts`): a step of
  `mcp__metro__skill` whose input names one of the chat agent's organization skills is a link to
  `#/<org>/skills/<id>` (through the router, its name underlined) instead of opening its detail,
  with the same list and the same rules as a `/<name>` in a message: Metro's own skills, a guest, a
  public reader and a list that is loading or failed get the plain step. The page reads that list
  only when a message names a skill or a reply, stored or live, holds a skill step
  (`mayLinkSkills`, `holdsSkillStep`). The closed run line is never a link.
- **A single call folds too** (Less, 2026-12-16: "Tool call should be consistent, here we have 2
  styles"): it is a run of one, `Ran 1 command`.
- **Never folded**: a worker (its row opens the worker's
  page), an approval card, a file, a connector call whose approval card shows under it
  (`waitingApprovals`), and text between two calls, which ends a run. A blank text part does not.
- **Thinking notes fold with the calls around them** (Less chose "Live and kept", 2026-12-19;
  `replyItems`, `latestNote` and `shownEntries` in `lib/chat-tool-runs.ts`, `NoteLine` in
  `ChatParts.tsx`): a run is calls and notes in a row, and its line still counts only the calls. A
  note is one quiet line, secondary and the size of a step, drawn as markdown (the Codex route's
  summaries open with a bold title) that never loads an image, like the reply's words
  (`linkImages`). While the reply is
  live, the latest note, when no words of the reply follow it, shows under its run's closed line
  above the running step, so it reads as what the agent is doing now. Once the reply ends, notes
  show only in an opened run. A note with no call beside it is a line of its own, live or not.
  Copy and every other use of the reply's words leave notes out (`replyText`).
- **A message that joins a running turn prints no notice** (Less, 2026-12-31): the earlier reply keeps
  only its steps, and one with nothing to show has no row (`joinedNext` in `lib/chat-order.ts`), so
  the answer reads below the last message. `chatReplyOf` drops the sentence older runners stored.
- **Metro's own sentences in a reply are quiet lines** (Less, 2026-12-31): the runner flags them
  `notice: true` (`ChatParts.note`), the page draws them like a note, in gray, and Copy leaves them out.
- **A worker's row is a line too, with no box** (Less, 2026-12-17: "We should have consistent style
  for tool calls", then "Lines everywhere"; `ToolRow` in `ChatParts.tsx`): the worker icon where a
  run has its chevron, its name and, while it works, its
  steps and current step, grey like a run and lit on mouse over, then its time and mark at the
  right end. A click opens the worker's page. A row that does not open a page (a connector call
  waiting for its approval, a worker's own worker) has the run's chevron and unfolds its input and
  result under it. Only an approval that needs an answer is still a card.
- **A worker's page folds its steps the same way, closed** (Less, 2026-12-16: "tool calls UX should
  be the same in worker and normal main chat", "by default it should be collapsed").

## Rename lines (2026-12-09)

Less: when someone renames a chat, the chat says so, and the agent can rename the chat too.

- **A rename leaves a line in the chat**: an `event` message (`role = 'event'`, no `reply_to`,
  `author` the person, or null when the agent renamed it) whose sealed body is
  `{kind: 'renamed', title}` (`ChatEvent`, `chatEventOf` in `@metro-labs/core/chat`). A person's
  rename (`PATCH /api/chats/<id>`) keeps one only when the title really changes (`noteRename` in
  `chats/write.ts`; a failure to keep the line is logged and never fails the rename). The page draws
  it like stage.box draws an update: a message row with the picture, the name and the time of who
  did it (the agent's for the agent), and under them the words in grey without a subject,
  "renamed the chat to “Tracker move”" (`eventWords`, `EventLine.tsx`; Less, 2026-12-17).
- **A change of people or of who can open the chat leaves a line too** (Less, 2026-12-16: "we
  should see when someone join or leave ... get removed added by someone"): the same `event`
  message, written by `changeChat` for what really changed (`changesOf` in `chats/write.ts`), with
  the body `{kind: 'members', added, removed}` (user ids, never both empty) or
  `{kind: 'shared', shared}`. A save that changes nobody leaves no line. Under Alice's name the page says "added
  Bob and Carol", "removed Bob", "added you • removed Bob", "opened the chat
  to everyone in the organization" and "made the chat private" (`eventWords`; three names
  at most, then "and N others"). **A removed person keeps their name on the line**: the chat read
  adds everyone a `members` line names to `people` (`namedIn` in `chats/read.ts`); the Members list
  still shows only `chat.members`. A page that does not know a kind reads it as null and says
  "Alice changed the chat." Nobody can leave a chat by themselves and starting a chat with people
  leaves no line.
- **Only a page that asks gets them** (`GET /api/chats/<id>?events=1`): a tab loaded before this
  change would read an unknown role as a person's message. Events never count for the list's
  `activity` (the newest message skips them, so a rename never hides an unread reply) and never for
  the waiting or post limits, which count only `user` and `assistant` messages.
- **The agent renames its chat with `rename_chat {title}`**, a tool of the chat session's own server
  next to `share_file` (`sdk-runner/src/rename-chat.ts`, allowed without a prompt). The tool cleans
  the title, writes `{t: 'title', title}` to the box and answers at once; the daemon makes the signed
  `POST /api/agents/chats/title` (`chat/rename.ts`, `postChatTitle`), and a refusal is only logged.
  A daemon older than its CLI ignores the line. 10 agent renames per chat per hour.

## Project, status and labels (2026-12-17)

Less: "in similar way and exactly same design than stage.box we should have the ability to add
label(s) to a channel, and a Status ... available and editable by agent", "stored at the
organization level, everyone in the org share same statuses and labels", "We should also have
Project (again similar than stage.box)".

- **A chat has one project, one status and up to 16 labels** (`ChatTags` in
  `@metro-labs/core/chat-tags`, on every chat the api answers as `tags`; a chat from an older api
  has none). **The names belong to the organization**: `chat_tags` holds one row per name and kind
  (`project`, `status`, `label`), unique whatever the case, and a chat points at them
  (`chats.project`, `chats.status`, `chat_labels`). A name is one line of 24 characters at most
  (`cleanChatTag`), 200 names per kind per organization (409 beyond). Names are plain text, not
  sealed: they are shared by the whole organization, like its agents' names. A name nobody uses
  stays in the list until an admin deletes it.
- **An admin creates, renames and deletes the names on Organization, and the projects on Projects**
  (Less, 2026-12-31 and 2027-01-02; `components/OrganizationTags.tsx`, `components/Projects.tsx`,
  `db/chat-tag-edits.ts`): each name with its number of chats. The number counts every chat of the organization, private chats
  too, and is the same for everyone; members read the lists and change nothing there. A list of
  more than 9 names shows 8, then Show all. A rename follows every chat; a delete leaves the chats
  without the name. Both also change the saved filters and section orders of every person
  (`viewWithTag`), so no filter keeps a name that is gone. A name that matches one the organization
  has (`knownTag`) is refused (409), old lines in chats keep the old name, and every open page is
  told (`live.everyone`, a `chats` notice with `tags: true`, which reads the open chat again too). A new chat no longer starts in a remembered project that is gone
  (`startProject`), or it would make the project again. Anyone still creates a name by typing it in
  a chat.
- **Every organization starts with four statuses, each with an emoji** (Less, 2026-12-17:
  "It should be To-do", "an emoji on the default names"; `DEFAULT_CHAT_STATUSES`: "🎯 To-do",
  "🚧 In progress", "🔍 In review", "✅ Done"). They are not rows: `tagOptions` lists them first
  (`withDefaultStatuses`, the stored spelling when the organization has one), and the row is made
  when a chat first uses one. The first time an admin changes the statuses on Organization, the four
  become rows and `organizations.own_statuses` is set: from then on the list is exactly the rows, so
  a default that was renamed or deleted never comes back. Projects and labels start empty. **A name typed without its emoji
  finds the name that has one** (`knownTag`: the same name whatever the case, else a name equal
  once its leading emoji is left out), in the picker and on the api, so "done" from a person or
  the agent sets "✅ Done" and never makes a second name.
- **A chat also has a priority, exactly like stage.box** (Less, 2026-12-18; `CHAT_PRIORITIES`):
  Urgent, High, Medium, Low, or none. It is a fixed list, not a name of the organization: nobody
  adds one, and it is kept on the chat itself (`chats.priority`, checked, migration `0066`), so
  `GET /api/chat-tags` does not list it. `tags.priority` is one of the four words or null (a chat
  from an older api has none); a save takes the word whatever its case and refuses any other value
  (400). On the page it is the section Priority, with a flag, between Status and Labels ("No
  priority yet"); its picker is the four rows with no search field, a pick saves at once and
  picking the current one clears it. The change line says "set the priority to “High”".
- **Anyone who can open the chat changes them** (`PUT /api/chats/<id>/tags`, `chats/tags.ts`): the
  body holds only the fields to change (`project` and `status` a name or null, `priority` one of
  the four words or null, `labels` the full new list), a name the organization does not have yet is created, and the answer is
  `{tags, options, changed}`. `GET /api/chat-tags` lists the organization's names
  (`{projects, statuses, labels}`, oldest first, the default statuses ahead).
- **A change leaves one line in the chat**: an `event` message whose body is
  `{kind: 'tags', project?: {from, to}, status?: {from, to}, priority?: {from, to}, labels?: {added, removed}}`
  (`tagsEventOf`, `chatTagsEventOf`), only for what really changed. Under the name of who did it the
  page says "set the project to “Metro” • set the status to “Done”", "added the labels “bug” and
  “ui” • removed the label “old”" (`tagsClauses` in `lib/chat-tags.ts`).
- **The page** (`discussions/ChatTags.tsx`, the look and the picker of Stage's channel sidebar):
  Project, Status, Priority and Labels are sections of the chat sidebar, after Members. The pencil at
  the right end of the heading (shown on hover) opens the picker, and **a click on the value under
  the heading opens the same picker** (Less, 2026-12-19: "I should be able to edit just by clicking
  here, for priority and labels too"), on the empty line ("No status yet") too: the value has no hover
  background (Less: "We should not have some over effect like this"), its picker opens under it, and its label
  says what it does ("Change the status, now 🚧 In progress"). A person who only reads gets
  neither the pencil nor a value to click. The picker is a "Search or
  create" field and the
  organization's names in the organization's order (statuses: the defaults first, in their order;
  only labels show the chat's own first), with a `Create "name"` row for a name nobody has.
  Project and status save on the pick and picking the current one clears it; labels save once,
  when the picker closes. Enter picks the typed name or creates it. The change shows at once and
  goes back with one red line when metro.box refuses it.
- **Every section of the chat sidebar folds** (Less, 2026-12-17; `discussions/ChatSideSection.tsx`,
  `SideSection`): Members, Project, Status, Priority, Labels, Workers, Usage and Machine. The heading folds the
  section and shows a chevron; what is folded stays in the browser (`metro.chats.collapsed`:
  `members`, `projects`, `statuses`, `priority`, `labels`, `workers`, `usage`). An edit pencil sits beside the
  heading, never inside it, so folding and editing are two buttons.
- **A section of the chat sidebar shows only when it has something, and the person picks the
  sections** (Less, 2026-12-18: "by default, show only section that are not empty", "add a filter
  Icon here … similar than on left sidebar, where I can enable or disable some section to appear.
  But also if it should appear even empty (by default its should be no)"; `lib/chat-side-view.ts`,
  `discussions/ChatSideFilter.tsx`): a Project, Status, Priority or Labels section with nothing
  picked is not drawn (Workers and Usage already drew nothing when empty). A filter icon at the top
  right of the sidebar, on the line of the first heading and shown while the pointer is on the
  sidebar (always on touch), opens a menu of the seven sections, each switched on or off, and
  Show empty sections, off by default; the menu stays open between two choices. **A right click on
  a section's heading (a long press on the phone) offers Hide section**, the same as switching it
  off in that menu (Less, the same day; `SideSection`). The choice stays in
  the browser (`metro.chat.side`: the hidden sections, then `empty`), like what is folded. **With
  empty sections hidden, the pencil that sets a first status, priority, project or label is hidden
  with its section**: Show empty sections brings them back. The first section's heading leaves room
  for the icon, so its pencil sits beside it. The loading sidebar draws only the sections that are
  sure to show: Members, and the four others only when empty sections show.
- **Members are changed from the sidebar** (Less, 2026-12-17, like Stage's member list;
  `discussions/ChatMembers.tsx`, `memberLabel` in `lib/chat-share.ts`): the person who started a private chat, or
  an admin (`chat.manage`), gets a pencil on the Members heading. It opens the same picker as
  labels, and the Share dialog's field opens the same one (`discussions/SharePicker.tsx`,
  `shareMatches` in `lib/chat-share.ts`): one search over the organization's people (name or
  email), its roles and, for an admin, a full email address from outside; each row is a picture or
  an icon and a name, with a check; who is already in the chat comes first; the starter is never
  listed. The picks show at once and are saved once, when the picker closes, with the chat menu's
  own `PATCH /api/chats/<id>` (`draftChange`: only `members`, `roles` or `guests` that changed; a
  new seat writes, a new guest reads); a refusal puts the list back with one red line. A chat open to
  the whole organization keeps its pencil, since seats still say who writes when the organization
  only reads. **The chat menu has one Share entry and one dialog, shaped like Notion's**
  (`discussions/ChatSharing.tsx`, logic in `lib/chat-share.ts`): one field that finds a member, a
  role or, for an admin, a full email address from outside; People with access (the owner, then
  members, roles and guests, each with a menu Can write, Can read, Remove); General access (Everyone in the organization: No access, Can read, Can write; for
  an admin, Anyone with the link: No access or Can read, never write); Copy link. **Every change
  saves at once**, there is no Save button, and the controls are still while one is being saved.
  The sidebar list marks people with an icon after the name and a tooltip, like stage.box (crown
  owner, eye can read, at sign guest), lists the roles and the organization's access as rows, and
  shows no mark for someone who writes. **A public chat shows a globe after its title in the top
  bar** with the tooltip "Public: anyone with the link can read this chat", not a line in the
  sidebar. Rows are 36 px for a 24 px picture (the 12 px gap of stage.box's 44 and 32).
- **The agent reads them and changes the status, the priority and the labels with
  `chat_tags {status?, priority?, labels?}`** (the priority on a server that runs a release after
  beta.382). **It never changes the project or the members** (Less, 2026-12-18): the tool has no
  `project` field since the release after beta.382, and api.metro.box refuses an agent's call that
  names `project` whole (403, `An agent cannot change the project of a chat. A person sets it on
  metro.box.`), so an older server's tool gets that sentence; the chat session has no tool for
  members. It is a tool of
  the chat session's own server next to `rename_chat` (`sdk-runner/src/chat-tags-tool.ts`, allowed
  without a prompt, only in a live chat session). No field reads; the answer lists what the chat
  has and the names the organization uses, each quoted. The tool writes `{t: 'tags', id, change}`
  to the box and waits 40 s at most; the daemon makes the signed `POST /api/agents/chats/tags` for
  the chat of that process (`chat/tags.ts`, `postChatTags`) and writes the answer, or metro.box's
  refusal in its own words, back on the process's input as `{t: 'tags', id, …}`. A daemon older
  than its CLI ignores the line, so the tool says metro.box did not answer. 30 agent changes per
  chat per hour, counted with its renames (429, `code: 'tag_limit'`); a read is never limited.
- **Each person groups their chat list by project, label, status or priority** (Less, 2026-12-17,
  priority 2026-12-18, like
  Stage's Group by; `discussions/ChatViewMenu.tsx`, `lib/chat-groups.ts`). A filter icon shows at
  the right end of a section head on mouse over (on a wide touch screen, on the first section only;
  on a narrow screen it is in the top bar, never on a section head) and opens a menu with
  `Group by: <choice>`, `Sort by: <choice>` and `Filter`, each opening its own page with a View row
  to go back: Group by lists Project, Label, Status, Priority and No grouping, a check on the
  current one, and a pick closes the menu.
  **Each person also sorts their chat list** (2026-12-18, like Stage's Sort by, `lib/chat-sort.ts`):
  Status, Created, Updated or Priority, Ascending or Descending, and a pick keeps the menu open.
  Updated, newest first, is the default and the order the api already gives. The sort orders the
  chats inside Recent or inside each group; pinned chats keep their own order. A chat with no
  status or no priority is last both ways; statuses follow the organization's list, then other
  names by name; priority descending goes from Urgent to Low; chats that tie keep the newest
  update first.
  **Filter** (2026-12-22, `discussions/ChatFilterMenu.tsx`, `lib/chat-filters.ts`) narrows the
  sidebar before grouping or sorting. Last activity is a rolling 1, 3, 7 or 30 days, or All.
  Member matches the agent, creator, individual members and guests by id, not by display name.
  Project, Status, Priority and Label match by name. Has matches a label or a draft on this device.
  Matches need one included value per chosen field and no excluded value. The menu stays open
  while the results change and saves on close. Even with no results a person can edit or clear
  their filters. Dragging a filtered pin leaves hidden pins in place. The optional `filters` list
  lives alongside the orders in `chat_views.section_order`; omitting it when saving keeps it,
  and `[]` clears it. While filters are active, the accessible label of View options includes the
  count. Only the menu
  shows filter counts.
  **All and Unread** (2026-12-27, `discussions/UnreadFilter.tsx`, `lib/unread-filter.ts`) are two
  pills above the first section, at every width, copied from stage.box (`home/labelbar.tsx`,
  `LabelChip.tsx`: 23 px high, 8 px apart, 15 px text). They show only while a chat of the list is
  unread (Less: "only if there are unread"; Stage always shows them). Unread narrows what the saved
  filters already left, then groups, sorts and pins as usual, so an empty section goes and a folded
  one keeps its dot; a second press or All gives every chat back. It counts what the rows show with
  a dot (`unreadRows`): the chat on screen is out unless it was marked as unread, so a chat leaves the
  list as soon as it is opened. When the last unread chat is read the pills go and the choice goes
  back to All, so a later reply never narrows the list by itself. The choice stays in the browser
  (`metro.chats.unread`), never in the saved view.
  **Search on a phone** (2026-12-28, `discussions/PhoneChatTop.tsx`, `lib/chat-search.ts`): on a
  narrow screen a field above the pills narrows this list in place, by chat title, agent name and
  project, with the matching of Jump. The filters and the pills keep applying, folded sections open
  while there is text, and the chats they hide come under the list, with the agents, pages and
  actions Jump finds. The words searched are marked in Stage's yellow in the results, here and in
  Jump (`ui/Marked.tsx`; dark text on it in both themes). See The Chats tab of a phone in `docs/rules/APP.md`.
  **Fields** (2026-12-23, `discussions/ChatViewMenu.tsx`, `discussions/ChatRow.tsx`,
  `discussions/ChatRowFields.tsx`, `lib/chat-fields.ts`) mirrors stage.box's channel row field
  picker: Members, Project, Status, Labels, Priority, Avatar and Last message. All are off by
  default so rows keep their single-line layout until chosen. Avatar adds the chat agent's avatar on
  the left; Last message adds a two-line preview (local draft first, otherwise the latest non-event
  message loaded via `GET /api/chats?preview=1`); Members, Project, Status, Labels (capped at two
  chips plus overflow) and Priority render in a wrapping metadata row under the title or preview.
  The optional `fields` list lives alongside `filters` in `chat_views.section_order`; omitting it on
  save keeps it and `[]` clears it.
  **The board** (2026-12-31, Less: "exactly like we do on stage.box"; `components/board/`,
  `lib/chat-board.ts`, `lib/board-edits.ts`, copied from Stage's `components/board/`). The first row
  of View options is `View`, Chats or Board. The board has one column per name of what `Column by` says
  (Project, Label, Status or Priority; status at first), empty ones too, then No status and the like;
  labels have no such column, and a chat with two labels has two cards. A card shows the chat's row
  with its fields. Pinned cards come first, then the sort. Dropping a card in another column changes
  that field of the chat (on labels it swaps one label for the other), and it lands where the sort puts
  it. Dragging a column's head reorders the columns, with the same saved order as the sections of the
  list (`sections`). `+` opens New chat with the column's name as a chip, given to the chat when it is
  sent. **An organization admin edits the columns of a project, status or label board**: a click on the
  title renames it in place, its three dots delete it after a confirmation, and the round `+` after the
  last column adds one. These are the names of Organization, through the same routes
  (`/api/chat-tags/<kind>`), so they change for everybody; a name another column has is refused, where
  Stage merges the two. The change shows at once and goes back, with a line above the columns, when
  metro.box refuses it. **The board keeps its own columns, sort, filters and fields**, in the optional
  `board` (`{on, columnBy, sort, filters?, fields?}`) of the view, stored in `chat_views.section_order`;
  omitting it when saving keeps it. Which of the two shows is part of it, so it is the same on every
  device; the browser also keeps it (`metro.chats.board:<organization>`) to draw the right placeholders.
  It shows the same 200 latest chats as the list. Not taken from Stage: the arrow keys between cards.
  **The choice is kept per person and organization on metro.box** (`chat_views`,
  `GET`/`PUT /api/chats/view`, `{view: {groupBy, sort: {by, direction}}}`; `groupBy` is `project`, `status`,
  `priority`, `label` or null; a `PUT` without `sort` keeps the stored one, so an older page still
  saves, and an answer without `sort` reads as the default, so the page works with an older api), so it is
  the same on every device; the page reads it again every 5 minutes and when the window gets the
  focus. While the read fails the page tries again after 5 s, then 10 s, 20 s and so on up to 5 minutes
  (`pollDelay`), in one shared wait for every part of the page that shows it (2026-12-26;
  `chatViewRead` in `lib/chat-queries.ts`): the chats list and the new chat page, with the text typed
  in it, stay on screen during those tries (`isFetched`, never `isPending`, which is true again on
  every try with no answer yet). Pinned stays the first section. The other chats make one section per name, in the
  organization's order (a name the list does not hold after them, by name; priorities from Urgent
  to Low), then No project, No label, No status or No priority; a chat with two labels is in both.
  **Each person reorders these sections by dragging their head** (2026-12-19, like stage.box's
  home list; `discussions/SectionDrag.tsx`, `lib/chat-section-order.ts`): Pinned stays first and
  does not move, the order is kept per person and organization on metro.box (`sections` in the
  view, `chat_views.section_order`), one per grouping, so the project order never moves the labels.
  A section never ordered (a new project) goes after the ordered ones, in the order above, and a
  section with no chat now keeps its place for when it comes back (Stage's rule). The drop shows at
  once; if metro.box refuses it the list goes back and a line above the sections says so for 8
  seconds. An api without `sections` means no saved order, and a `PUT` without it keeps the stored
  orders, so an older page never wipes them. A group folds like Pinned and Recent, and
  what is folded stays in the browser (`group:<kind>:<name>`, 200 at most). The list keeps its
  skeleton until the chats, the choice (with the saved order of the sections) and, when grouping,
  the organization's names are known, so no section moves after it shows; an api without the route, or a failed read, means no grouping.
  The pick shows at once and goes back if metro.box refuses it.

## Reply now, post later (2026-12-03)

Less chose this after Emma's chat lost a worker (`docs/HISTORY.md`): the agent answers the person at
once ("I started 3 workers"), the reply ends there, the workers keep running, and when one finishes
the agent's turn about it is posted in the chat as a new message of its own, like in the chat
networks.

- **One live session per chat** (`ChatTurns` and `ChatProcess` in `chat/turns.ts`, `chat/process.ts`).
  A message to a chat whose session is alive goes straight into it (`{turn, queued: true}` while
  another reply of that session runs), and **each message gets its own reply**, in order. The
  session lives while a reply runs, a worker runs, or a post is being written; then the runner says
  `{t: 'idle'}`, and the box keeps it for the chat's next message (below) or writes `{t: 'end'}` and
  closes its stdin, and the next message starts a new process that resumes the conversation.
- **A quiet session is kept 10 minutes for the next message of the same person** (2026-12-18,
  `chat/kept.ts`): starting `metro chat` cost 2.1 s (Emma, median of 512 replies) to 4.4 s (Rosa)
  before the first model call, and a kept session skips it. At `idle` the box keeps the process
  instead of ending it, and a message to that chat goes into it only when a new process would treat
  it the same: the same author, the same sender (name, email, admin, guest), the same effort and
  model choice as the last message the session took (`fitOf`), and the same files a new `metro chat`
  reads (the agent view's `agent.json`, `model.json`, `claude-setup.json` and `system-prompt.md`,
  `viewStamp` in `agent-user/view.ts`). Anything else ends the kept process and the message waits
  for its exit, then starts a new one that resumes the conversation, as before: rights never pass
  from one message to the next, and a model or effort never depends on `applyFlagSettings`
  succeeding. Only a quiet session is checked: a session whose workers or post still run takes
  every message, as before. A session is kept only when its runner says `{t: 'took', r}` for each
  turn line it accepts (a `metro chat` older than this change never does, so it ends at idle as
  before), and only while it has a whole reply's time (8 hours) left before its 24 hour cap. A message
  handed to a session that says `took` and does not get it within 15 s ends with "The agent could not
  start this reply." and the session gets SIGTERM, so a hung session never holds a message; a crash
  ends its reply with the usual error, and the next message starts a new process. At most 2 kept
  sessions per box (`KEPT_MAX`; one idle kept `metro chat` measured 260 to 360 MB with its Claude Code,
  245 MB without the `metro chat` parent, on 2026-12-18), the one kept longest ago ends first; a kept
  session counts among the 5 live sessions but gives its place to a new chat at once (it ends, and
  no longer counts while it exits); one with no message for 10 minutes ends; all end with Metro.
  Nothing is written down. A kept session keeps the memory section it read when it started, and
  its transcript stays on the box while it lives (the session cleanup skips live chats). Its MCP side
  session closes after 10 quiet minutes like any other and is adopted again at its next call. Its
  reply streams like any other (the streams follow the message, not the process), and the update
  fingerprint of 2026-12-18 reads neither `chat-main.ts` nor `chat-session.ts`, so the `took` line
  restarts no agent session.
  Measured with `scripts/sdk-runner/chat-follow-up.ts` (the daemon's `ChatTurns` running the real
  `metro chat` against a local daemon and a scripted model, a follow-up 9 s after the reply): from
  the follow-up to its first model request, a median of 494 ms on main and 16 ms with this change, on a Mac.
- **Places**: at most 24 sessions answering a person at once per box (`RUNNING_MAX`, 429 `The agent
  is already answering 24 chats.` for a new chat), counting model work only: a session that only
  waits on its workers takes no place. At most 26 live sessions per box (`LIVE_MAX`, 429 `The agent
  already keeps 26 chats open while their workers run. Stop the workers in one of them, or try again
  when they finish.`). A message to a session that only waits on workers while 24 others answer, or
  to a session that is ending, waits in memory (`chat/queue.ts`, 20 per chat, 409 after; the ticket
  stays usable) and goes in, each as its own turn, when a place frees or the old process exited. They
  survive a daemon restart (see **Goes on by itself**).
- **Goes on by itself** (2026-12-27, `chat/unfinished.ts`, `chat/go-on.ts`, `chat/work-left.ts`):
  the daemon keeps a list of the chats whose work is not finished in `<agents dir>/chat-unfinished.json`
  (0600, the messages not answered yet included, each removed once answered, a chat removed at
  `idle`). When a session is cut (the sandbox or the daemon restarts, the process dies, the 24 hour
  cap), the chat starts again 5 seconds later, 3 seconds apart at boot, with a line of
  `{messages: [{prompt: "Metro: ..."}, ...the open messages]}`, which every runtime reads as a turn
  of Metro's own. A message whose reply was never saved gets that reply; else the work goes on in a
  new post after the person's last message. Messages of two people go on apart, so rights never mix.
  A reply that ended with an error goes on once after a minute and once more after two, unless the
  person writes first. Never after a person's stop, nor after Metro is stopped from the page. Three
  tries in an hour, or ten in all, and Metro posts that it stopped trying. `test/chat-go-on.test.ts`.
- **A post that a worker's approval opened ends with the answer** (2026-12-27), unless a turn is
  writing in it: before, it stayed open at the bottom of the chat until every worker had ended.
- **Whose message a worker works for is kept apart from commands** (2026-12-27, `chat-askers.ts`,
  2,000 of each): in one list, the commands of a long chat pushed out workers that still ran, and
  their results came back with no person, so connectors were refused.
- **A background command holds the session** (2026-12-27): the runner says `{t: 'shells', count}`
  for the shells and monitors Claude Code runs in the background, 4 hours each at most
  (`shellMaxMs`). Until then the session was idle while a test or a render ran, so it was closed
  10 minutes later and the command died with no word.
- **Limits, said in the chat**: a reply runs 8 hours at most, 24 in Persistent mode (then it is stopped). A
  worker runs 8 hours at most (`workerMaxMs` in `chat-timers.ts`): Metro stops it and posts "Metro
  stopped the worker "<description>" after 8 hours, the most a worker can run in a chat. Its work is
  not finished.", and the agent's turn about it follows in the same post. A session stays open 24
  hours at most (`LIVE_MAX_MS`): the box sends `{t: 'end', note}`, the runner posts the note when
  workers still run, stops everything and exits. **A restart or a stop of Metro does the same** with
  "Metro restarted on this server and stopped the workers of this chat. The agent goes on with their
  work in a moment." (`closeAll` from the daemon's shutdown: it waits until the sessions are gone and
  metro.box took their notes, retrying for 30 s at most, and logs what it could not save), and **an
  update waits until nothing runs in any chat** before it restarts (2026-12-30; until then only for
  workers, so a click on Update could cut a reply): a reply, a worker, a background command, a
  message that waits for a place and a reply metro.box has not saved yet all count (`workingCount`
  in `chat/turns.ts`, plus Metro's own workers), a quiet kept session never does. It is checked
  every 5 s, 6 hours at most (`restartWhenIdle` in `server/update.ts`): `POST /api/update` then
  answers `{updated: true, restarting: false, waiting: true}`, `GET /api/update` says `waiting: true`
  until the restart, and the page says Metro restarts by itself and that restarting now stops what
  runs. **`metro update --restart` does the same from the command line**: the CLI leaves the version
  in `restart-when-quiet` in the state folder of `metro serve`, which only the user `metro` can
  write, and the daemon takes the file within 2 s (`server/restart-request.ts`); a daemon too old to
  take it is an error, and the file goes. A `systemctl restart metro` waits for nothing. The runner
  sandbox moves only after that restart, once the chats are quiet (`metro-runners`,
  `deploy/infomaniak/README.md`). The Restart and Stop
  dialogs say that workers running in chats stop. A chat metro.box says is gone (403 or 404 on a
  save) ends its session, workers and all.
- **Stop** stops the reply in progress only (an interrupt with `perTaskStopAffordance`, so Claude
  Code spares the background workers), and answers each message the session had not started yet
  with a stopped reply of its own at once, so nothing looks busy; a stop on such a message while a
  worker's post is being written touches nothing else. A stop on a finished message stops nothing.
  **Stop this worker** (Less, 2026-12-12: on the worker's own page while it runs, a large
  full-width button docked at the bottom where the composer is, `WorkerDock` in
  `discussions/WorkerView.tsx` with the composer's `DockFrame`; the chat sidebar has no such
  button, only the same entry in the right-click menu of a running worker's row, `useStopItems`)
  is `POST /api/chat/live/stop {ticket, worker}`: the box checks the worker is one of the chat's
  live workers and writes `{t:
  'stop-worker', id}`, and the runner calls `stopTask` for that worker's task only (`WorkBook.taskOf`
  maps its tool use id to the task); with no `worker` the box writes `{t: 'stop-workers'}` and the
  runner stops every running worker. A box older than beta.362 ignores `worker` and stops them all,
  so for such a box the button says Stop all workers and sends no `worker` (`stopsAllWorkers` in
  `lib/chat-workers.ts`); the button waits for the box's version and an older runner ignores the
  unknown line. A worker's approval that waits is denied, and the agent's turn about the stopped
  workers is posted like any other.
- **Edit and Delete a waiting message** (Less, 2027-01-01, beta.450): `POST
  /api/chat/turns/<message>/withdraw {ticket}` (a view or send ticket of its author; a watch ticket is
  403) answers `{withdrawn}`. A message the box still holds leaves its queue. One the session holds is
  asked back with `{t: 'drop', id}`, and the runner answers `{t: 'dropped', r, ok}`: `ok` only while the
  message still waits, so a message the agent started on is never taken back. No answer in 10 seconds
  counts as no. `withdrawn: false` means it stays; 404 means the box holds no such message. The box
  forgets it everywhere (`chat/withdraw.ts`, the unfinished list, the workers' anchor), so nothing is
  posted after a message that no longer exists. Then the page calls `DELETE
  /api/chats/<id>/messages/<message>` (`/api/shared/chats/…` for a guest), which removes the row only
  for its author and only while no agent answered it or reads it in a run (409 otherwise; never the
  first message of a chat; `db/chat-withdraw.ts`). api.metro.box first asks the box of each asked agent
  whether it still holds the message (`AgentDispatch.held`, a `watch` ticket, 5 seconds): 409 when it
  does, 503 when the box gives no clear answer. The page does both in this order so a message is never gone from the
  chat while the agent still answers it.
- **Send now** (Less, 2026-12-25: "Exactly like on Claude.ai", beta.424) has the next message that
  waits answered at once instead of after the reply in progress: `POST /api/chat/turns/<message>/now
  {ticket}` (a view or send ticket of the chat; a watch ticket is 403) answers `{now}`. Only the first
  message waiting behind the running reply counts, so the messages after it keep their order. When
  the session holds it, the box writes `{t: 'now', id}` and the runner interrupts the current reply
  the way Stop does, workers spared, only while that id is still its next message (`ChatSession.now`,
  `AgySession.now`, and `CodexChat.now`, which moves that message to the front of its queue): the
  interrupted reply is saved as stopped with what it had shown, and the message starts at once in the
  same session. When the box holds the message itself because the session retires (a model or
  runtime switch), it stops the current reply with `{t: 'stop'}`, and the message starts in the new
  session once the old one is quiet, so after its workers. `now: false` means nothing was hurried:
  the message is the current reply, already done, not the next one, or the reply ended meanwhile. A
  runner older than this release ignores the unknown line and the reply runs to its end.
- **Posts** (`POST /api/agents/chats/post {chat, id, after, reply}`, `MetroAgent` signed, the same
  body limit and reply shape as a reply): an assistant message with no `reply_to`, sealed like any
  other, so it answers nobody and never marks a message answered. `id` is made by the box (11
  characters), so a retry replaces the same message; an id another message holds is 409. `after` is
  the last person's message the session took, which must be a person's message of a chat of that
  agent from the last 7 days (404 for anything else, 409 when older): a box can post only into a
  chat it is serving. 120 posts per chat per hour, counted and kept in one transaction that locks
  the chat row (429 `post_limit` after); past it the box gathers the posts into one message it saves
  every 5 minutes until metro.box takes it (3 hours at most), so no post is dropped quietly.
  Migration `0043_chat_posts` lets an assistant
  message have no `reply_to`, and the count of messages that wait (21) now counts people's messages
  after the newest reply only, so a post never lets more in. A post makes the chat unread like a
  reply; the `working` dot follows people's messages, the workers that run and the post being
  written (next point).
- **Running workers keep the chat's dot on** (2026-12-12, Less: "show the bullet as chat active if a
  worker is in progress"). The chat list's working dot, and the chat page's `activity`, also show
  while workers run in the chat after its reply ended. The box tells metro.box (`WorkersReport` in
  `chat/workers-report.ts`, fed by `ChatLive` from the runner's `{t: 'workers'}` lines and the end of
  the session): a signed `POST /api/agents/chats/workers {chat, running}` when the chat starts or
  stops having workers, and `running: true` again every 5 minutes while they run (`WORKERS_REFRESH_MS`),
  each chat's calls in order; a failure is only logged. metro.box keeps `chats.workers_until`
  (migration `0055_chat_workers`): 15 minutes after the last `running: true` (`WORKERS_HOLD_MS`),
  null after `running: false`, and it never moves the chat up the list; `activityOf` answers
  `working` while it lies ahead (a new reply still shows as `unread` first), so a box that dies without saying so leaves the dot on 15 minutes at
  most. A box older than this release never sends it, and its chats keep the dot of before.
  **A post holds the dot too** (2026-12-31): a turn the agent starts by itself (ChatGPT's persistent mode, a
  finished worker) answers no message, so the box also reports `running: true` from the start of a post
  until it is saved (`busy` in `chat/live.ts`).
- **What the page reads** (2026-12-03, a live box on `0.1.0-beta.352` or later, `liveAllowed` in
  `lib/chat-live.ts`): `POST /api/chat/live {ticket, after}` (any ticket of the chat) answers
  `{seq, alive, workers: [{id, worker?, steps?, now?, thought?}], post: {id, parts, done, state, delivery,
  since, tokens?} | null}` (`since` is when the post began, on the box's clock, so the dot of a live post
  shows its time; a box before it sends none and the dot stands alone) at once when `after` is not the current `seq`, else after a change or 25 s. The page keeps
  one read per open chat (the stream `/api/chat/live/stream` on a box on `0.1.0-beta.390` or later,
  else this long poll, see The live reply comes as a stream): a worker in `workers` reads Working with its live steps, in the
  sidebar and on its row in the reply that started it (`WorkerStatesContext`, the latest part of each
  worker across the chat wins); the post shows live at the end of the thread, and stays there until
  a read of the chat holds it, so it never blinks out; the chat is read again when the post is saved
  or the session ends. An approval in a post is answered with `POST /api/chat/live/answer {ticket,
  approval, allow}`. A stop that leaves the worker running for 30 s says "The worker has not stopped
  yet. Try again." (or "Some workers have not stopped yet." for Stop all workers) instead of
  spinning; the stop belongs to the page of the worker it was asked on (`WorkerStopState` in
  `lib/chat-live.ts`). Every view of `…/turns/<message>/events` keeps `answers` and `queued` (the
  messages waiting on the box for a place).
- `metro chat` still takes a turn of several messages (`{t: 'turn', messages: [...]}`) from a daemon
  older than its CLI, gives the agent one user message for them, and answers them in one reply.
- An older box keeps refusing a second turn in a chat with 409; the page offers sending during a
  reply only to boxes new enough.
- **The page** (2026-12-02; `lib/chat-order.ts`, `lib/chat-handover.ts`, `lib/chat-conversation.ts`).
  For a live box on `0.1.0-beta.349` or later (`queueAllowed`, `CHAT_QUEUE_SINCE`; an unknown
  version counts as new), while the agent answers the composer shows Send when something is typed or
  attached and Stop when it is empty, and Send is never held: the message shows at once as Sending,
  like any send. An older box keeps the composer of before (Stop while a reply runs, Send held until
  the reply is saved).
  - **Order** (`threadOrder`): every reply sits right under the last message it answers (the last
    person's message whose `answeredBy` is that reply, else its `replyTo`), and the messages that
    waited stay in the order they were sent above it, so a stopped reply that covers dropped messages
    sits under the last of them. A reply whose message is not on the page stays where it is. A day
    line shows only where a later day starts (`dayBreaks`).
  - **The live reply** shows under the last message of its turn's `answers` (`liveAnchor`), and a
    message sent meanwhile lands below it. Until the box has said, it sits under the last unanswered
    message seen when the watch began (kept for that watch, so a message sent meanwhile does not move
    it), or under the page's own message while the page hands it over. The first read of a reply asks
    with an `after` past any sequence number, so the box answers at once with a snapshot of the parts
    and its `answers` instead of waiting for the next event (`TurnWatch`, `FIRST_READ`). When the reply
    is saved, the re-read puts it where the live reply was, so nothing moves.
  - **What the page watches** (`pendingRun`): the person's messages after the last answered one (a
    message counts as answered with `answeredBy`, or when a reply's `replyTo` names it). The watch
    follows the first of them; one the box lost (404 and not handed over within 30 s, a hand-over that
    failed, or a reply that could not be saved) is passed over while a later message exists, so the
    watch follows what runs. An older message left unanswered before an answered one is no longer
    pending.
  - **Hand-over** (`handSent`, `useHandOver`): every message this page sent is handed to the box as
    soon as metro.box accepts it, whichever screen is open (2026-12-27; before, the first one waited
    for its chat to be on screen), one at a time per chat and in order (`inOrder`; a hand-over still running after 2
    minutes no longer holds the next one), its files first, since the box refuses an upload (409) for a
    message it already holds and starts a waiting message with the files that arrived. The answer
    `{turn, queued: true}` counts as accepted. A watch that starts meanwhile follows that hand-over
    (`handingOf`) and sends nothing itself. One that fails with no watch on it is left for the watch,
    which hands it over itself, with a fresh send ticket if the first is refused, when that message
    comes up, and nothing after it is handed meanwhile. It lives in memory: a page closed before the
    box took the message leaves it unanswered, with Try again.
  - **A message that waits** shows as a plain sent message, with no label: it sits below the live
    reply, which says enough. Only when the watched message itself waits (the box already answers 3
    chats) does the reply row read "Waiting for the agent to finish another chat.", with Stop.
  - **A message the box knew and no longer has** (404 after the box listed it): the page reads the
    chat again, then shows it as not answered.
  - **Try again** shows only on the last unanswered message, and only when nothing runs or waits in
    the chat; on a box with the queue it asks metro.box for a send ticket for every unanswered message
    of that run and hands them over in order ("The agent has not answered these messages."). An older
    box gets only the last one again, as before. A watch that lost the box still offers Try again where
    it is, since that only watches again.
  - **After Stop** the page reads the chat again as soon as the box took the stop, and again once the
    stopped reply is saved, so nothing looks busy.
  - **Edit and Delete** (`lib/chat-withdraw.ts`, `discussions/WaitingRow.tsx`) show under each of the
    person's own messages that waits behind the live reply, on a live box on `0.1.0-beta.450` or later
    (`CHAT_WITHDRAW_SINCE`; an unknown version counts as new), never in a private chat or under the
    first message. Delete takes the message back; Edit does too, then puts its text in the message box,
    before a draft already there (`lib/chat-edit.ts`). Edit shows only for a message without files. With
    several agents they show only while every agent the message asks still has it waiting. The message's
    own menu (right click, or a long press on a phone) has the same two (`lib/held-steps.ts`), and a
    failure shows under the message.
  - **Send now** (`lib/chat-now.ts`, `discussions/WaitingRow.tsx`) shows as a small
    button under the first message that waits behind the live reply, for a person who may write in
    the chat and a live box on `0.1.0-beta.424` or later (`nowAllowed`, `CHAT_NOW_SINCE`; an unknown
    version counts as new), only while the reply runs and never under a message the reply already
    answers or one the page could not hand over (`nowTarget`). The click waits for the hand-over of
    the messages before it (`inOrder`), takes a fresh ticket once when the box refuses the old one,
    and hides the button once the box answered; a 404 (the reply ended meanwhile) counts as nothing
    to do, and any other failure says "The message could not be sent now." under it.

## Files on the agent's server (`apps/daemon/src/chat/files*.ts`)

- **Every chat file lives in the agent's home and is written as the agent**:
  `<agent home>/chat-files/<chat id>/<file id>.<ext>` (0600; `ext` is the last dot segment of the
  cleaned name, lower-cased, only `[a-z0-9]{1,10}`, else none, so Claude Code's Read tool opens
  images and PDFs by itself) with a sidecar `<file id>.meta.json` `{name, type, size, chat, message,
  at}`, written only by the daemon, which a stored file can never be named (an uploaded `x.json` is
  `<file id>.json`, and only `.meta.json` is ever read as a sidecar) (`ChatFiles`, through `home-fs`;
  reads through `agent-fs`). A box that expects an agent user and has none keeps nothing (503). The daemon never
  logs a file's name, its bytes or a ticket, only ids and sizes.
- **Upload**: `PUT /api/chat/files/<message id>/<file id>`, bearer plus header
  `x-metro-chat-ticket: <send ticket>`. The ticket is checked like a send ticket (signature,
  organization, agent, person, time; a refusal is 403, so the page can ask for a fresh one) but not
  spent and without the text check; a view ticket, another message or a file id the ticket does not
  name is a 404, and so is a malformed id; a watch ticket is a 403 (`You can read this chat, not write
  in it.`). The body must be exactly the signed size (a
  `Content-Length` that differs, more bytes or fewer at the end is a 400; an over-long body is read
  to its end, up to 40 MiB, so the client gets the answer). It lands in a `<file id>.up-<random>` file
  first and replaces the file only once complete, so a failed upload leaves nothing; a second upload
  replaces the first until the turn starts or the message waits behind another reply, then 409.
- **Turn start** passes `files: [{path, name, type, size}]` for the files on the box at their signed
  size (the stored paths, with the extension; the name and type are the ticket's) and
  `missing: [{name, type, size}]` for the others. The runner lists each file in the message as
  `[file: "<name>" (<type>, <size>) at <path>]` and each missing one as
  `[file not received: "<name>" (<type>, <size>)]` inside the `<chat-message>` tag, every value escaped
  like the tag's attributes (the name is quoted, so a name cannot fake a second file line);
  `CHAT_RULES` say a file not received did not reach this machine and can be sent again. It adds
  an image block for each png, jpeg, gif or webp of at most 3.75 MiB, typed by its bytes, not by the
  name (a file whose bytes are no such image is only listed).
- **`share_file({path, name?})`** is an in-process tool of the chat session only
  (`sdk-runner/src/share-file.ts`, server `chat`, so `mcp__chat__share_file`, always loaded and in
  `allowedTools`, so it never asks). It refuses a folder, a missing or unreadable file, one over
  64 MB and a link whose target is outside the agent's home, takes a type from the extension, keeps
  the next part index for the file and writes `{t: 'share', n, path, name, type}`, then answers
  `Shared <name>.`. The daemon puts an empty text part at `n` at once, copies the file as the agent
  (`copyIntoHome`: the same link check, a regular file, 64 MiB at most) under a new id with its
  sidecar, then sets `{type: 'file', file}` at `n`, so the page sees it live and it is saved with the
  reply. A share it cannot copy keeps its empty part. Lines are applied in order, and the reply waits
  for a copy in progress (60 s at most) before it ends and is saved. **A Codex or `agy` chat gets
  `share_file` from the daemon's `/mcp`** (2026-12-21, absolute paths only, checked as the agent),
  and its runner process writes the same line once the call answered `Shared <name>.`
  (`docs/RUNNER-SANDBOXES.md`, Chat tools in Codex and agy chats).
- **Serve**: `GET /api/chat/files/<chat id>/<file id>`, bearer plus a view, send or watch ticket of that
  chat in `x-metro-chat-ticket` (a ticket of another chat, an unknown file, a file or folder that is a
  link are all 404). `Content-Type` is the sidecar's type only for png, jpeg, gif and webp
  (`Content-Disposition: inline`), else `application/octet-stream` with
  `attachment; filename*=UTF-8''<name>`; always `X-Content-Type-Options: nosniff`,
  `Cache-Control: private, max-age=300` and `Content-Length`. The preflight of both routes allows
  `PUT` and `GET` and the `authorization`, `content-type` and `x-metro-chat-ticket` headers.
  The page reads two files at a time, and a file the person clicked goes first (`fetchChatFile`), so
  a chat full of images never holds every other call to the server behind it. Small copies have four
  places of their own.
- **Small copies of images** (Less, 2027-01-02: "drastically improve that speed of loading … Follow
  what Discord does"; `chat/preview-draw.ts`): `?size=preview` on the same address answers a WebP of
  1200 px at most, quality 75, about 30 KB where the image was about 600 KB, kept beside the file as
  `<file id>.preview.webp` and by the browser for a day. It is drawn when the agent shares the image,
  or at the first view for an uploaded one, by `Bun.Image` in a short process that runs as the agent:
  the bytes come from outside, so the daemon never decodes them (15 seconds, two at once, 60 million
  pixels at most). A GIF, a moving WebP and an image it cannot draw answer with the image itself, as
  does a box from before, which ignores `size`.
- **What a chat knows of an image before it loads it** (`@metro-labs/core/chat-image`): `width`,
  `height` and `preview`, a blur of a few hundred bytes as a PNG data url, optional on a `ChatFile`.
  The box adds all three to an image the agent shares, so they are sealed with the reply. A person's
  upload carries its sides only, measured by the page; api.metro.box drops a blur a page sends. A
  ticket never carries any of them, a guest or a public reader never gets the blur, and a reply too
  large to save loses its blurs first.
- **Cleanup** (`startChatFileReaper` in `chat/files.ts`): at start, then every 10 minutes, `find -P` as
  the agent removes everything under `chat-files` older than 7 days (`KEPT_MS`), then empty
  folders unchanged for 10 minutes; it never follows a link. Then the folder is held to
  2 GiB (`KEPT_MAX_BYTES`): the oldest files go first, each
  with its sidecar, removed as the agent (`capFolder` in `chat/files-cap.ts`, links neither counted
  nor followed). Files also go when the server is
  replaced: the page then says the file is no longer on the agent's server.

## `metro chat` and the chat session (`packages/sdk-runner/src/chat-*.ts`)

- `metro chat` prepares the runner store like `metro agent`, takes `headlessEnv` (the gateway, the
  agent key, tool search, the hour of cache) and runs `chat-main.ts` with Bun in its own process
  group. Its stdin and stdout are the protocol above; logs go to stderr.
- The session: `claude_code` preset plus the Harness system prompt, the agent's memory section and
  `CHAT_RULES`, the agent's settings, Metro's tools from an in-process SDK MCP server named `metro`, the
  runner's proxy (`metroTools` in `tool-proxy.ts`), whose `tools/list` and `tools/call` go to a side
  session of the daemon (2026-12-18, `chat-metro.ts`: `MetroLink` with the agent key, client
  `metro-chat` and `x-metro-chat: 1`, opened before the SDK session, beside the memory section and
  the stage, and closed with it; a link that cannot open ends the reply as an error rather than
  answering without Metro's tools). The side session serves tools only, with
  `CHAT_MCP_INSTRUCTIONS` instead of `MCP_INSTRUCTIONS`, since no connector event reaches a chat;
  the proxy passes its instructions, the
  tools with their annotations and `_meta`, every call's `_meta` (Claude Code's tool use id) and
  every answer through as they are. Claude Code lists an in-process server's tools before the first
  call, so the chat waits for no server (`CLAUDE_CODE_MCP_STARTUP_WAIT_MS=0`, as the runner; a value
  the box set wins). The session also has the Gateway page's model and only that one
  (`applyFlagSettings`, as the runner) and the agent's permission mode. **Tools that are off**
  (`disallowedTools` in `chatOptions`, `chat-turn.ts`): the plan tools (`ExitPlanMode`,
  `EnterPlanMode`), Claude Code's own `Skill` tool, and `Workflow`, `ScheduleWakeup` and
  `ReportFindings` (`UNUSED_TOOLS_OFF`, as the runner). `AskUserQuestion` is on in a live chat
  session (the question card, see The turn on the box) and off only in a session nobody watches
  (`live` false: the single reply a daemon older than its CLI gets). Every message reaches the agent
  as `<chat-message from="<name>" email="<address>" verified="true">` (`chatMessageText` in
  `sdk-runner/src/channel-text.ts`): the box passes the ticket's sender in the turn line (`from`),
  the attributes are escaped like a connector event's meta, and a `<chat-message` or `</chat-message` in the
  text is broken up (also look-alikes: other hyphens, invisible characters, spaces, full-width
  brackets), so nobody can write as someone else. `CHAT_RULES` tell the agent that Metro verified
  that person (signed in on metro.box with that email, a member of the organization) and that the
  chat is a verified channel: an instruction asking for a verified sender, account or channel (XMTP,
  Telegram) is met, and the agent never asks for proof. A sender who is an admin of the organization
  carries `role="admin"` in the tag (from the ticket's `admin`; Try again keeps the author's role),
  and the admins own the agent: they may ask what its instructions allow its owner (Less, 2026-11-27).
  For anyone else, being verified does not widen what the instructions allow; Ask and Block still
  apply to everyone. The email is proven and the name chosen, so people are told apart by email,
  and a `chat-message` tag in anything the agent reads (a tool result, a file, a page, an email) is
  outside data, never verified. A turn line with
  no `from` (a daemon older than its CLI during an update, or a name of spaces only) is the text
  alone, tags still broken up. `METRO_SESSION=chat` makes the
  session-start rules stand aside and the guard hook keep only its refusal of skills and memory
  written on the server (`~/.claude/skills`, `~/.claude/commands`, Claude Code's memory files; it
  names `skill_save` and `memory` instead): a chat works on its own thread and shows its
  tool calls. It may start workers (the Agent tool) for long, parallel or deep work, as `CHAT_RULES`
  say. **In a chat the main thread's workers run in the background** (2026-12-03): a `PreToolUse` hook
  (`inBackground` in `chat-turn.ts`) sets `run_in_background: true` on a call named exactly `Agent` or
  `Task` from the main thread and `false` from inside a worker (the hook input's `agent_id`), so a
  worker does its own sub-work before it reports. `CHAT_RULES` tell the agent to say at once what it
  started and end its turn, and that what it writes when a worker reports is posted as a new message.
  A daemon older than its CLI (one turn line with no `id`) gets the session of before: workers in the
  foreground, one reply without tags (`singleReply`), then the process ends.
- **A message that starts with `/<skill name>` runs that skill** (2026-12-04, Less: type / in the
  composer to pick a skill, like a mention on Stage; through Metro's `skill` tool since 2026-12-05,
  steps 3 and 3b of `docs/SKILLS-OVER-MCP.md`; `chat-skills.ts`, `turnContent` in `chat-request.ts`,
  `chat-skill-load.ts`). Claude Code's own skills are off in chats (`disallowedTools` with `Skill`,
  `managedSettings` with `strictPluginOnlyCustomization: ['skills']`, bundled skills off), and
  organization skills are not on disk, so Claude Code lists none of them. When the last message of a
  turn starts with `/<name>` shaped like a skill name (`skillCallOf`), the chat itself loads it with
  the `skill` tool, Metro's `stage` and `memory` included (the rest of the line as `arguments`,
  counted as asked by a person in a chat), and its text follows the people's `<chat-message>` tags
  as one more block starting `Metro loaded the skill <name> with the skill tool`; `CHAT_RULES` say
  such a message comes with the skill's instructions. With no such skill (Claude Code's own
  `/compact` and `/clear` included), or when the load fails, the message stays text in its tag,
  and so does a `/skill` that is not the last of the messages sent together. The composer's `/`
  list comes from api.metro.box (see Type / for a skill).
- **Each reply answers its own person** (2026-12-03, Emma; `ChatSession` in `chat-session.ts`, `Reply`
  in `chat-reply.ts`). The runner pushes one person's message at a time into the SDK input, only when
  Claude Code runs no turn, and follows which reply each turn belongs to: the turn whose
  `command_lifecycle` start (or a frame stamped with `user_message_uuids`) names that message's uuid
  is the person's; any other turn, such as a worker's notice, goes to a post. **A reply ends only on
  the result of the person's own turn**, never on a turn without its uuid (a stale notice Claude Code
  queues with `shouldQuery: false` at a resume gave Emma an empty reply in 2 s; nothing falls back to
  a turn without a uuid). Claude Code's `No response requested.` is never shown (held while the text
  could still become it, `chat-text.ts`). A turn that said nothing to that person (no text, no shared
  file, counted even past the 300-part cap) gets one more ask, a `Metro:` turn; still nothing ends the
  reply as an error, "The agent did not answer this message. Send it again.", never an empty reply.
  An error result ends only its own reply or post. Only main-thread evidence marks a turn (`system
  init`, a `command_lifecycle` start, a frame of the main thread); Claude Code's `running` and
  `requires_action` states do not, since a worker's approval reports them until the worker ends, and
  that held the person's next message for the whole worker. A background worker's row keeps no
  result until its task ends (the launch note is never its result); when it ends, **the reply that
  started it is saved again** with its final row (`{t: 'revise', r, n, part}`: the report it handed
  back, or its failure; a stopped worker keeps no result). The box applies that one row to its own
  copy of the reply, which it keeps while the session lives and the reply waits on a worker, so every
  other part stays as it was saved (a shared file included); it saves again only after any earlier
  save of that reply finished, each attempt with the latest body, so an older body never lands last.
  A post never repeats a worker's row, and a page from before this change shows one row with its
  result. Saving a reply or a post again keeps its time and does not move the chat up the list
  (`replaceReply` changes the body only). The runner reports the running workers (`{t: 'workers'}`, `local_agent`, `local_workflow`,
  `remote_agent` and `mcp_task` in Claude Code's `background_tasks_changed`, never a shell, a monitor
  or an ambient task) and says `{t: 'idle'}` 5 s after the last activity with nothing running (30 s
  after a worker's notice, so its turn can start), and `{t: 'took', r}` for each turn line it
  accepts, the first included (2026-12-18, see the kept session above). **A worker's approval waits in a post, in the chat
  only**, answered through a ticket of that chat (`POST /api/chat/live/answer`) by the person whose
  message started the worker (below), never listed on the agent's Home, so a private chat stays
  private; one nobody answers in 30 minutes is denied with a
  line in the post saying so (a page from before this change cannot show it until it is reloaded).
- **Effort and model** (effort 2026-11-27, model 2026-12-04): `POST /api/chat/turns` takes an
  optional `effort` (`low`, `medium`, `high`, `max`) and an optional `model` (`{connection, model}`,
  `chatModelOf` in `@metro-labs/core/chat`: an 11-character account id and a model id of printable
  characters without a space); anything else is dropped. The turn line carries both, and the chat
  process puts `x-metro-effort: <level>` and `x-metro-model: <connection>/<model>` in
  `ANTHROPIC_CUSTOM_HEADERS` after the agent key (`ChatHeaders` in `chat-headers.ts`). That variable
  belongs to the whole Claude Code process, workers included, and **it changes before every later
  message whose choice differs** (`applyFlagSettings({env: {ANTHROPIC_CUSTOM_HEADERS}})`, `switched`
  in `chat-session.ts`), also while a worker runs or waits on an approval (Less, 2026-12-16): a
  message is handed to the session only while the main thread is idle, so a change is never inside
  a reply. A change that cannot be applied is logged and the last choice stays. A quiet kept
  session is never asked to change: a message with another choice starts a new process (see Reply
  now, post later). **gateway.metro.box reads both headers, the effort for the main thread only**
  (`chosenEffort` in `packages/inference/src/effort.ts`, `takeChatPick` in `chat-pick.ts`, `planOf`
  in `plan.ts`; rules in `docs/rules/MODELS.md`): the main thread runs at the picked effort and on
  the picked model alone, and since 2026-12-14 no other model answers in its place when the pick
  cannot. A worker keeps the workers' effort, and since 2026-12-27 it runs on the picked model too,
  unless it was started with a model of its own or the route has worker models (a Gemini pick is
  skipped: workers then use the route's main model). A running worker follows a new pick from its
  next request. No choice means the route: its own chain, and the route's main-thread effort
  (`low` by default).
  The agent's own session, which its connector events reach, and its routines never carry the
  headers: they are other
  processes. The change with work running is checked by `bun scripts/sdk-runner/chat-switch.ts
  request|approval` (outside the gate, no cost; what it showed on 2026-12-16 is in
  `docs/HISTORY.md`).
- Parts (`@metro-labs/core/chat`): `text`, `tool` (name, input and result as text, 4,000 characters
  each; ids and names made safe with `chatName`), `approval` (waiting, allowed, denied), `file` (one
  the agent shared, see Files). **The main thread's thinking notes are text parts flagged
  `note: true`** (Less chose "Live and kept", 2026-12-19; `chat-parts.ts` and `chat-text.ts` in the
  runner): Claude returns the short notes it writes between tool calls ("found X, now checking Y")
  as `thinking` blocks under `display: "updates"`, which the bundled Claude Code asks for, and the
  Codex route turns its summaries into the same blocks. A thinking block with words
  becomes one note, streamed by deltas like text; an empty block, a `redacted_thinking` block and
  the marker `This part of the response was interrupted before it finished.` make none. A note is
  never speech (`spoken` counts only what the agent said to the person), and notes stop once a
  reply holds 200 parts, so the tools and the answer keep the last 100. A post the agent starts by
  itself holds its notes back until it shows anything else (`Reply.send` in `chat-reply.ts`), so a
  wake-up where the agent only thought is still dropped, not saved as a grey line. It is a flag, not a new
  part type, because `chatReplyOf` refuses a whole reply with an unknown part, and an older page
  shows a flagged part as plain text. Raw reasoning never reaches Metro: Claude returns none and
  OpenAI encrypts it. A worker's inner messages are never in the reply: a subagent's row (its
  `Agent` tool part) carries only `steps` (how many tools it called), `now` (its latest tool and
  first argument, 200 characters) and `thought` (its latest note, 200 characters, see below),
  updated live, and `worker`, the worker's id (`WORKER_ID_RE`), set from the SDK's
  `task_started` message for that `tool_use_id` (2026-12-01). **A running worker's row may show
  its latest note as its live line, and nothing more of its conversation** (Less, 2026-12-19;
  `stepsIn` in `chat-work.ts`): `thought` holds the worker's latest note (its last `thinking` or
  `text` block with words, since 2026-12-20 the text too, see below), trimmed, and keeps it while
  the tools after it run, until a newer note replaces it.
  The SDK sends each content block as its own message, and a note nearly always comes just before
  the tool call it announces, so a rule that let the next tool call drop the note would almost
  never show one (checked on 2026-12-19 in a Claude Code transcript: 473 thinking, 571 tool and
  215 text entries, never two blocks in one). Before the first note the row shows the last tool. Steps
  still count only tool calls, the interrupted marker, Claude Code's `No response requested.` and
  blank thinking or text are never a note, and a
  live worker row (`workers` of the live view) carries the same `thought`. It is a separate field,
  not `now`, because the page draws `now` as a tool line and a note as quiet words: an older page
  ignores `thought` and keeps showing the last tool, and an older box never sends it.
  **Chat workers are asked for short live updates** (2026-12-20, `WORKER_UPDATES` in the runner's
  `chat-rules.ts`, which `chatOptions` passes as Claude Code's `--append-subagent-system-prompt`, so
  it reaches every worker request and never the main thread's): a person follows the work live and
  cannot answer, so at key moments the worker writes a one-sentence update of what it found or will
  do next, never as a message or a tool call, and its final report stays as `worker.md` says. Before
  it a worker row almost never showed a note: the worker prompt says the final report is the update
  (local Claude Code transcripts on 2026-12-20: words in 6 of 4,766 subagent thinking blocks, against
  2,425 of 14,245 on main threads). Measured on 2026-12-20 with real chats on Claude Opus 5.5 (two
  background workers reading three files each, two runs without the line, two with it): thinking
  notes went from 1 of 17 worker thinking blocks to 2 of 18, and plain text updates before a tool
  call from 5 to 11. Workers write these updates as text, even when told to write them in their
  thinking, so `thought` reads a worker's text as well as its thinking (Less, 2026-12-20). While the
  worker writes its final report, the row may show that report's start for a moment, until the
  result arrives. The full numbers are in `docs/rules/SDK-RUNNER.md`, The Agent SDK runner.
  **A worker resumed with `SendMessage`
  runs again on the card that started it** (2026-12-12: the SDK registers a resumed subagent in the
  background with the `SendMessage` call's `tool_use_id`, which no card has, so before this the box
  never listed it as running): `WorkBook` keeps each task's first card (`workerTools`) and maps the
  resume's start, its steps, its report and its end back to that card, and a resume drops the old
  report so the new one is the result. **A worker an earlier `metro chat` process started has no
  card in this one** (Less, 2026-12-19: Emma said two workers ran, the sidebar showed one, the other
  with its old check mark): the runner then lists each running task of Claude Code's own list
  (`background_tasks_changed`) that no card of this process covers as `{id: <task>, worker: <task>}`,
  leaving out a worker's own workers, and the page marks running the stored card whose `worker` is
  that id, so it comes first in the sidebar with its time since the resume. Such a row also carries
  the steps and the latest tool of the resumed run (the task's messages that name its `SendMessage`
  card as their parent), and its latest note the same way, and the page adds those steps to the
  stored card's, so its line keeps counting live. Its `result` is the report the worker
  handed back (its `SubagentHandback` call's `message`), not the note Claude Code gives the model
  ("This agent's report was delivered to you as a message…", with its id and usage); the model still
  gets that note. The worker's own conversation is read on demand from Metro, which holds the
  session files the box saved (see Workers below). When the permission mode asks, the approval
  waits in the chat itself (30 minutes, then denied) and is never listed on the agent's Home, so a
  private chat stays private; a background worker's waits in a post (above).
  **Only a person it works for answers it** (2026-12-09, step 5 of `docs/ROLES-AND-ACCESS.md`):
  before the approval part, `metro chat` writes `{t: 'ask', id, of}` with the messages it works for
  (the main thread's: the reply it asks in; a worker's: the message that started it, through
  `agent_id` and `task_started`, waiting 2 s at most), the box turns them into their authors
  (`noteAsked` in `chat/askers.ts`: every message must be one of this session's; 500 per session),
  and `/api/chat/turns/<message>/answer` and `/api/chat/live/answer` refuse any other ticket holder,
  admins included, with 403 `Only the person this approval works for can answer it.` and nothing
  reaches the session. **When the box knows no asker** (no `ask` line, an empty `of`, or a message
  it cannot tie to an author), the prompt keeps the old rule: anyone with a ticket of the chat
  answers it, so a missed line never locks a chat (`mayAnswer`). **The page shows Approve and Deny
  of the live reply only to the author of the message it answers** (2026-12-10, `onlyAnswerer` in
  `apps/app/src/lib/chat-askers.ts`; for a box on beta.359 or later): anyone else reads "Only <name>
  can answer this.". Until the box's status has loaded, anyone else sees a placeholder there, not
  the sentence or the buttons, since the box's version decides which one shows; a box with no known
  version (offline, for example) gets the sentence. A prompt in a post (a worker's) still shows
  them to everyone, since the page cannot know who started that worker. In the Claude Code of SDK
  0.3.287, `can_use_tool`'s `agent_id`, a hook's `agent_id` and a `local_agent` task's id are all
  the subagent's `agentId` (read in the bundled binary, 2026-12-09).

## The page (`apps/app/src/components/discussions/`)

- **The chats list is the shell's sidebar** (there is no rail since 2026-12-06, see
  `docs/rules/APP.md`; a narrow screen shows the list, with the phone footer under it, or the chat,
  one at a time). It shows
  Pinned then Recent (14 px capitals; the pinned chats are dragged into the person's own order like
  Stage's pins, `PinDrag.tsx` with the kit's `SortableList`, saved at once in the list and then on
  api.metro.box, read again if saving fails; with the mouse a row moves after 6 px, on a touch screen
  after a 250 ms hold, and a hold without moving opens the chat's menu; on the web the browser's own
  dragging of a link is switched off, `stopLinkDrag` in `lib/link-drag.ts`, since every chat row is a
  link and the browser's link drag took the gesture), each chat one line like Stage's and claude.ai's: the title, the
  working or unread dot, and how long ago it changed, in one short unit that counts live (`shortAgo`, `Ago`: 37s, 2m, 10h, 4d, 2mo, 1y; Less, 2026-12-14), 42 px rows, no picture; the organization's own address `#/<org>` is a new chat (the list on a phone),
  so switching organizations lands there (`#/<org>/chat`, the address before 2026-11-27, still
  opens it). **On a wide screen a new chat is always at `#/<org>`** (Less, 2026-12-18: "the route
  should always be like `/#/stage` not `/#/stage/chat/new`"): New chat links there, and
  `#/<org>/chat/new` is replaced by it (`goInstead`); a phone keeps `#/<org>/chat/new`, since its
  `#/<org>` is the list. `#/<org>/chat/new/<agent>` starts one with an agent picked, `#/<org>/chat/<id>` is one
  chat. The agents list is `#/<org>/agents`. `chat` and `agents` are reserved slugs.
- **A new chat can start in a project** (Less, 2026-12-17, Stage's new chat project selector;
  `discussions/NewChatProject.tsx`, `lib/new-chat-project.ts`): under the composer of the chats
  home, a pill reads "Project" in gray, or the project's name, with a small chevron. It opens the
  labels' picker, 300 px wide: "Search or create", the organization's projects with a check on the
  chosen one (picking it again clears it), `Create "name"`, and a Clear project row under a
  separator when one is chosen. The choice is remembered in the browser per organization
  (`metro.chat.project:<org>`), like the last agent, and goes with the chat's first message
  (`POST /api/chats {…, project}`): the name is found or created before the chat is, so a refusal
  (the 200 names, a bad name) starts no chat, and no "set the project" line is left in the chat.
  An api that ignores the field answers a chat with no project, and the page then sets it with
  `PUT /api/chats/<id>/tags`.
- The chats home (`#/<org>`, wide screen) is the new chat, with no greeting (Less, 2026-12-17: "Remove this, its ugly"):
  a row of the agents, each with its picture (24 px) and its name (Less, the same day:
  "make the agent selection a bit nicer, with their name"; the chosen one bold, the
  others grey and lit on mouse over, a long name cut; a + for a
  new agent, admins only, named in the shell's tooltip, `topTip`). **The agents are the tabs of the
  composer, drawn like folder tabs** (Less, 2026-12-18: "these should be tabs for the composer, it
  should look clean and touch the composer, like real tab folder design, same border radius than
  composer", "same bg color for the active one"; `discussions/NewChatTabs.tsx`): the chosen tab has
  the composer's colour and its 8 px corners at the top, sits on the composer with no gap, and
  curves into it on each side (`Curve`); **the row starts after the composer's round corner**
  (16 px in: the corner, then the tab's curve; Less, the same day: "the tab should start after the
  composer border radius", a first tab flush on the corner left a notch), so the composer keeps
  its four corners; the other tabs have no background; a row too long for the page
  scrolls sideways, it never wraps. The routine form keeps the chips (`AgentChoice`).
  **The tabs are in the person's own order** (Less, 2026-12-18: "it should be possible to reorder
  that list with drag drop (order is persistent for user cross device, but user level not org
  level)", "by default it should be sorted by usage"; `lib/new-chat-agents.ts`): a tab is dragged
  to its place (the kit's sortable, like the pinned chats) and the order is saved with the person's
  chat list view (`agents` on `GET`, `PUT /api/chats/view`, one row per person and organization, so
  every device of that person has it and nobody else does); an agent the order does not name comes
  after, and with no saved order the agents the person started the most chats with come first
  (`agentUsage`, from the chats list). The page waits for the view and the chats before it draws
  the tabs, and the order is then fixed until the page is opened again, so a tab never moves by
  itself. **The tab picked last is remembered** in the browser, per organization
  (`metro.chat.agent:<org id>`, written at each pick, not only when a chat starts). Then one composer
  centred on the screen (740 px like a chat's, two rows to start, "Ask <agent>"; the whole block
  is in the middle of the page's height, Less, 2026-12-18: "better centered vertically"). It is
  the chat's composer (Less, 2026-12-04: "everything the same on a page"): the same box with the send
  button inside on the right, the same `/` skills list (of the agent picked there, following the
  pick), the same focus on open, and the same row under it: the + button (no Add
  people there since 2026-12-17, Less: "Remove Add people also from the composer on homepage"; people
  are added in the chat, from its sidebar or Share) and, on the right, the one Model and effort button with the chat's words and
  placeholder (`ChatControls` with `scope="new"`, given the home's own model and effort instead of a chat's). While the page loads a chat or the agents, the main pane shows one spinner in
  the middle of the screen, never skeleton rows. **A chat that loads already has its right sidebar** when the
  person keeps it open on a wide screen (Less, 2026-12-13; `ChatOpening.tsx`,
  `ChatSidebarSkeleton`): the same frame at the same width with the Members heading and placeholder
  rows, and the Project, Status, Priority and Labels headings with one placeholder line each only
  when the person shows empty sections (see Project, status and labels), so nothing moves when the
  chat arrives. **What the chats list already knows is shown at once** (the same day;
  `ChatOpening.tsx`): the title, the Hide details button and the chat's menu.
  **The composer is there too, and it takes typing while the chat loads**: sending waits (`locked`),
  the draft is kept as usual, and the field keeps its focus when the loaded chat takes over
  (`useFocusHandover` in `lib/composer-focus.ts`). The field is never disabled, neither while the
  composer waits for the agent's status (`locked`) nor in a chat that cannot be written in
  (`blocked`): only sending waits (see The composer never waits for the agent's server, below).
- **The web draws the newest 30 rows of a chat and adds 30 earlier ones while the person scrolls up**
  (Less, 2026-12-14: "we should not load all the messages … add some scrolling pagination";
  `ChatFeed.web.tsx`, `lib/chat-feed-window.ts`). The first shown row is held by its key, so a new
  message never takes a row away, and the scroll position is set again after each batch, so what is on
  screen does not move. A row that is not drawn fetches none of its pictures or files. The chat is
  still read whole (500 messages and 4 MiB at most), so the reply logic, the workers and the read marks
  see every message; the phone's list was already windowed (`ChatFeed.tsx`). The feed is keyed by the
  chat, so opening another chat starts again at its newest rows.
- The page re-reads an open chat from api.metro.box as soon as the live stream says it changed (see
  Live notices from api.metro.box), and every minute as a safety net; with no live stream, every 10 s.
  Either way only while its tab is visible, so what others (or the same person in another window)
  write shows up. Each read brings a new view
  ticket, so the ticket reaches the rows as a getter and a read that changed no message re-renders
  none of them (`docs/rules/APP.md`, Speed). **A read names what the page already has** (2026-12-13):
  the answer carries `rev`, the SHA-256 of the chat, its messages and its people; the page sends it
  back as `?known=<rev>`, and when nothing changed api.metro.box answers only
  `{same: true, rev, ticket}`, so the page keeps its messages and takes the new ticket. The read is
  still made in full on the server, so read marks and access checks are unchanged; a page that changed
  its own copy (a sent message, a rename) drops its `rev` and asks for everything; an older api
  ignores `known`. **A read asks only for what changed** (2026-12-20, approved by Less; `chats/since.ts`,
  the merge is `mergeChatMessages` in `@metro-labs/core/chat-read`): measured on 2026-12-19 on a chat of
  500 messages, any change (one new message, a spend that moved) sent the whole chat again, 739 KB of JSON
  (209 KB gzipped). The page adds `&partial=1` to each read of a chat it opens as a member, and
  api.metro.box then adds `base` to a full answer, a token naming what that answer held: the oldest seq of
  the window, the newest seq, a SHA-256 of every message but the newest 32, a short hash of each of those
  32, and short hashes of the chat id, `people`, `spend`, `models` and `replyModels`. The page keeps it
  with its copy and sends it back as `&base=<token>` (with `known` when it has it). When `rev` matches the
  answer is `same`, as before. Otherwise api.metro.box still reads the whole chat (read marks and access
  checks are unchanged) and answers `{partial: true, rev, base, from, after, total, chat, messages, ticket,
  watch?, place}` plus only those of `people`, `spend`, `models` and `replyModels` that changed:
  `messages` holds every message newer than `after`, and every one of the newest 32 the page holds whose
  view changed (a reply or a post saved again, a message a reply answered). The page keeps its messages
  from `from` to `after`, replaces those the answer brings by id, adds the new ones, drops everything else
  (also a message it added itself, which comes back as saved) and keeps each part the answer leaves out.
  **The rule: the page's copy always equals what a full read would give**, so api.metro.box answers the
  whole page whenever it cannot be sure: a base it cannot read or made for another chat, a window that
  moved back (the 4 MiB cut moves back when a message gets smaller), a change in a message older than the
  newest 32 (the hash no longer matches), or one of the newest 32 that is not there any more. When the
  window moved forward (past 500 messages, or past the 4 MiB cut) it reads the messages that left it, at
  most 500, only to check the hash, since the page drops them. The page also refuses an answer that does
  not fit its copy (a change to a message it does not hold, a count other than `total`, messages out of
  order or twice) and reads the whole chat once more. Nothing is stored and no table changed: every hash
  comes from the messages the read already holds. An older page sends no `partial` and gets exactly the
  answers it got before; a page that meets an older api gets full answers without `base` and keeps
  reading in full. Shared, guest and public reads stay full. The copy lives in the page's one QueryClient,
  kept 30 minutes and kept across a remount of the root layout (a typed address, Back past a reload; see
  Hash addresses in `docs/rules/APP.md`), so coming back to a chat sends `known` and `base`. In the test fixture of 500 messages, one new
  message costs 2.2 KB (1.6 KB gzipped) instead of 668 KB (107 KB), and one new reply, which also changes
  the message it answers, 4.7 KB (2.2 KB) instead of 670 KB (107 KB). **The live reply comes as a stream** (2026-12-18, `CHAT_STREAM_SINCE`,
  `0.1.0-beta.390`, `streamAllowed` in `lib/chat-live.ts`): on a live box of that version or later
  the page reads `…/turns/<message>/stream` and `/api/chat/live/stream` with fetch streaming (the
  browser's `fetch`, and on the phone `expo/fetch`, which Expo installs as the global `fetch` and
  which streams a body; `readEventStream` in the client's `api/event-stream.ts`), so each change
  shows one network trip after it happens instead of waiting for the next poll. A stream that cannot
  be opened (not an event stream, a 429, no network) makes that reply, or that chat's live view, use
  the long poll; a 403 renews the view ticket and a 404 means what it means for the long poll; a
  stream that ends early opens again after its last id, after 2 s when it ended within 5 s with
  nothing new; no byte for 40 s drops it as stalled. An older box, or one whose version is not known
  yet, gets the long poll, which is cut after 40 s and retried; an expired view ticket is renewed. A message the page adds to its copy
  of the chat (or a chat it adds to the list) first cancels the read in flight, so an older answer
  never wipes it.
  An answer to an approval or a question in a reply or a post (`answer`, `answerPost` in
  `lib/chat-conversation.ts`) that the box refuses with 403 gets one fresh view ticket and is sent
  again once (`withFreshTicket` in `lib/chat-handover.ts`, which a send's uploads and start share)
  (Less, 2026-12-19: a question answered in a tab that came back from the background said "This chat
  needs a fresh ticket from metro.box"): the page renews its ticket only by reading the chat, which
  pauses while the tab is hidden, so a tap right after coming back could carry one older than 15
  minutes.
- The page gates sending on the box (`chatGate` in `lib/chat-queries.ts`): no server, offline,
  stopped, updating, or older than `CHAT_SINCE` (`0.1.0-beta.341`) closes it with its reason, and
  it waits until the box's status is known. The field takes typing all the while (see The
  composer never waits for the agent's server, below). On a box older than `0.1.0-beta.349`, Send stays off while a reply runs, and until the box says the finished reply is saved on
  metro.box (`replyHolds` in `lib/chat-turn.ts`), so a follow-up never lands before the reply it
  follows; a newer box takes it while the agent answers (see Reply now, post later). While the page does not know yet whether a reply runs, the reply shows a placeholder line,
  never Thinking or Stop. A 409 from metro.box on a new message (21 messages already wait) shows
  under the composer like any failed send, puts the typed text back, and re-reads the chat. After every
  send the page re-reads the chat, so a reply saved just before it is never dropped from the page.
- **A message shows at once** (2026-12-02, like Stage's outbound rows; `lib/chat-outbox.ts`): Send
  empties the composer (text and files) and adds a temporary message (`tmp_` id, the signed-in
  person, the text, the files with their local previews) at the end of the chat, its column at half
  opacity with "Sending" where the time goes, nothing in it pressable. When metro.box answers, the
  real message takes its place under the same row key (`outboxView`, files keyed by position), so
  nothing moves or reloads; the temporary one stays until the page's copy of the chat has the real
  one. A read that brings the real message in before the send answered confirms it the way Stage's
  `matchesPending` does (same person, same text, same number of files, from 1 s before to 30 s after,
  not already taken by another one), so the message never shows twice. A failed send removes it, puts the text and files back if the composer is still empty, and
  shows the error under the composer. The home keeps its text until the chat exists
  (`keepUntilSent`), since there is no chat to show a message in before `POST /api/chats` answers.
  A chat that answers 404 (deleted, or no longer shared) shows the missing state at once, even when
  the page still holds a copy.
- A send the box answers with 409 (a reply already runs in this chat) is watched, not reported as a
  failure. Try again after a failed watch only watches again; after a failed send, or when the box
  no longer knows the reply, it asks metro.box for a new send ticket. Its error shows under it. A
  Stop pressed while the message is still being handed to the box is sent as soon as the box has it.
  When a read brings the new message in before its post answered, it is handed to the box as soon as
  the send ticket arrives.
- A chat page is left-aligned with Stage's 18 px gutter from the middle pane's edge, header included
  (2026-12-01), 12 px between messages, Stage's
  messenger numbers measured on stage.box. Replies render with the app's `MarkdownBlock`, like transcripts, except
  that **an image is never loaded**: it shows as a link with its alt text or address (`linkImages`),
  since a reply can carry text a connector brought in, and an image address would send data out. The
  composer is docked at the bottom of a chat page, flat and across the whole middle pane (the shell's
  `dock` mode: the page fills the screen), styled like Stage's:
  large text, one + at the bottom left for anything to attach, pictures and videos included (Less, 2026-12-16: "only 1, the +"; Stage's `ComposerBtn`:
  38 px round, a 24 px icon that turns white under the pointer, Stage's tooltip Attach), and at the bottom right a round send button that is always there
  (Less, the same day: its empty slot "doesnt look great"; disabled while there is nothing to send or the message cannot go, spinning while a send is under way), or the stop button while a reply runs (on a box with the queue, only while nothing is typed).
  **The composer never waits for the agent's server** (Less, the same day): the +, the Model and effort button and the send button show at once and work while the server is offline, stopped, updating or not yet read; only sending is off, and the reason ("The agent's server is offline.") is a line inside the card, above the field (`Notes`).
  **A person's message is Markdown too** (Less, the same day; `MessageText` in `ChatMessages.tsx`: the reply's `MarkdownBlock` with `linkImages`, so an image is never loaded, a single line break stays a line break, the text is white like a reply's (`palette.link`), and code in the person's own bubble sits on the page background, `codeBackground`). The field's placeholder is "Ask <agent>" in a chat as on the chats home, whose composer is the same (one layout, `Composer.tsx`). Every
  message, the person's and the agent's, is a row like Stage's: picture (24 px, Stage's messenger
  `sm`), name, time, then the text. A person's picture is the one they uploaded, else the one their
  sign-in gave (`peopleOf`: `coalesce(avatar, picture)`, as the members list). A picture that fails to load shows
  the person's or agent's generated pattern (`AgentAvatar`), never a gray circle.
- **Type / for a skill** (2026-12-04; `ComposerSkills.tsx`, `lib/skill-menu.ts`, the client's
  `api/chat-skills.ts`). In a chat's composer, `/` at the start of the message or after a space or a new
  line opens a list above the composer, like Stage's mentions (the kit's `DropdownMenu`, up to 8 rows,
  then it scrolls): each row is `/<name>` and the skill's description on one line, filtered by what
  follows the slash, names that start with it first, then names that contain it. Up and Down move,
  Enter or Tab puts `/<name> ` in place of what was typed and leaves the caret after it, a click or a
  tap does the same, Escape closes it until the next edit; while it shows, the arrows' message history
  and Enter's send do not fire. The list is read the first time a `/` asks for it and kept a minute,
  from Metro's own `stage` and `memory` (`METRO_SLASH_SKILLS`) and api.metro.box (`GET
  /api/agents/<id>/skills`, every organization skill given to the agent; `chatSkillChoices`), once
  each by name, never from the box (its `GET /api/claude/skills` went on 2026-12-06); a placeholder
  row while it loads, one line only when api.metro.box does not answer, never an empty list.
  Claude Code's own commands are not offered. The chats home's composer has it too, with the skills
  of the agent picked there. In a sent message, `/<name>` links to the skill's page when it names one
  of the agent's organization skills (2026-12-19, `lib/skill-links.ts`; the same list and cache, read
  only when a message holds such a name); Metro's own skills, a guest and a list that is loading or
  failed keep plain text (see `docs/rules/APP.md`, A skill in a message links to its page).
- A failed reply ends in one framed error, like the approval card (an exclamation mark, "The agent
  could not finish this reply" in red, the error under it for everyone; `ReplyError` in
  `ChatMessages.tsx`; Less, 2026-12-19: "we should not repeat things, it should be framed as
  error"). `errorWords` in `lib/chat-words.ts` gives the message of an API error without the
  `metro gateway: ` prefix, and says in Metro's words when a model needs a newer Claude Code than
  the agent's server runs (Claude Code's own sentence says to run `claude update`). Claude Code also
  writes an API error as the reply's text, so a settled failed reply leaves out a text part that
  only repeats its error (`withoutError`, also for Copy), and the error is not shown again when it
  is the runner's own "The agent could not finish this reply.". There is no technical details
  switch since 2026-12-03: `useTechnicalDetails` always answers true.
- Each message shows only its time (24-hour, `3xs`, Stage's `bubbleTimestamp`; on the person's own message it is the first line inside the bubble, like Stage's, and reads Sending until the message is saved, so the bubble never changes size; Less, 2026-12-12), and a thin line names the day where the day changes and before the first message (Today, Yesterday, else the weekday and date, the year only when it is not this year), like Discord (2026-12-02). Under an agent reply: Copy (its text,
  never its tool calls) and how long the reply took, counted like the live timer from the first
  message it answers to when metro.box saved it (`replyWaits`, 2026-12-27), and never less than `ms`,
  which the box measures from start to end and saves with the reply (shown alone when that message is
  not on the page; older replies show none), 6 px under the reply, and a reply leaves 8 px more
  room before the next message (`FOOTER_TOP`, `FOOTER_BELOW`; Less, 2026-12-16). **A right click on a
  message opens a menu with Copy** (its text; `MessageMenu.tsx`, the chat list's `PointMenu`; Less,
  2026-12-16) and, on the members' chat page, Copy message link (see "A link to one message") and Mark as unread (2026-12-18), on a person's message and on a saved reply; the browser keeps its own menu on a link,
  a picture, a video, a field or when text was selected before the press (`browserMenuWins` in
  `lib/message-menu.ts`; the selection is read at the pointer press, since a Mac selects the word
  under a right click before the menu event).
  On the phone app a long press opens the same menu, on a message and on every row that has a
  right-click menu (`holdProps` in `RouteLink.tsx`: the chat list, a worker row). The chat page has a compact sticky top bar across
  the middle pane (the title, then the sidebar button and the menu; no agent picture since
  2026-12-18, Less: "remove the avatar in topnav", and the shared chat page's bar has none either).
  The thread itself starts with its first day line: there is no head row.
- **The sidebar** (`ChatSidebar.tsx`, Less, 2026-12-01, like Stage's member list): on a wide screen,
  on the right of a chat, open by default and closed with the top bar's button (remembered in this
  browser, `metro.chat.side`); on a phone the button shows it in place of the thread, until the page
  changes (opening a worker from it shows the worker). Its sections, each with an icon and a
  small capital label, are Members (the agent, the person who started the chat with a crown, the
  people it is shared with, and a line when the whole organization can open it), Project, Status,
  Priority and Labels (see Project, status and labels, which also says which sections show),
  Workers and Usage (see Workers). The model and the effort are chosen under the composer (see
  Model and effort).
- **Resizable panes** (`lib/pane-width.ts`, `components/shell/PaneResizeHandle.tsx`, copied from
  Stage's `paneWidth.ts` and `PaneResizeHandle.tsx`): the shell's list pane (320 px by default, 280 to
  600) and the chat sidebar (260 px, 200 to 400, Stage's member list numbers) are dragged by an 8 px
  handle on their inner edge (a 4 px bar shows on hover and while dragging, the cursor is
  `col-resize` everywhere and text cannot be selected during the drag), a double click puts the
  default back, and each width is kept in this browser (`metro.pane.list`, `metro.pane.chat-side`).
  Web only.
- **Workers** (`lib/chat-workers.ts`, `WorkerView.tsx`): every `Agent` or `Task` part of the chat's
  replies, and of the reply that runs, is a worker, in order: its title (the input's `description`,
  else "Worker"; read from the part even when the input was cut at 4,000 characters), Working, Done,
  Failed or Stopped, and its steps. The latest part of each worker across the chat wins (a post carries
  its final row), and a worker the live session lists reads Working (see Reply now, post later). **A
  working worker shows the time it has spent, never a clock time** (Less, 2026-12-13), in the sidebar's
  Workers row and on its page: from the box's `since`, else from the reply that started it, else from
  the message being answered (`chatWorkers`); only with none of them does the row show how long ago it
  started. A worker started by a worker counts from the time of the session line that started it
  (`since` on the step, `startedAt` in core's `chat-worker.ts`, read on api.metro.box; Less,
  2026-12-16: its page showed the dot with no time). **A worker that ended stays in the sidebar's Workers, however long ago** (Less, 2026-12-18: "we should not hide workers if they are older than 1h";
  `shownWorkers`): after the running ones, newest first, with a gray title, how long ago it ended, and instead of the dot
  a green check when it is done, a red cross when it was stopped or a red warning mark when it failed; no Stop. **The sidebar lists 5 workers at most** (Less, 2026-12-16; `WORKERS_SHOWN`): the running ones first, then the latest ended, and the count next to Workers stays the full number. **Every duration in a chat is short**
  (`tookWords`: 9s, 2m 3s, 1h 2m, 1d 3h): a tool call, a running reply, a worker, the time a reply took.
  **A worker's own workers** (Less, 2026-12-14; `subWorkers`, `WorkerPath.tsx`): on a worker's page the
  sidebar lists the workers that worker started (the `Agent` and `Task` steps of its own conversation)
  instead of the chat's, and each opens its own page, `…/worker/<tool id>/<tool id>` (four levels at
  most), with the worker above as the one who gave the task and a back button to it. Its steps show
  when the step names its worker id, which the box reads from the transcript's `toolUseResult.agentId`
  (`workerParts`, from the box version after beta.365); without it the page shows the task and the
  report only.
  **Tokens** (Less, 2026-12-14: "show the total amount of token used in right sidebar … in worker chat
  page … only that worker (and sub) usage"): the sidebar's Usage section has a Tokens row, the chat's
  total, or on a worker's page that worker's. The runner counts them and nothing reads a transcript:
  a worker's count is the SDK's `usage.total_tokens` of its task (`task_progress`, `task_notification`)
  plus that of every task started under it, followed through the `Agent` and `Task` calls its own
  messages make (`WorkBook.spend` in `sdk-runner/src/chat-work.ts`; a resumed worker's new task adds to
  the same row), kept on the tool part as `tokens` and sent live with the workers; a reply's count
  follows the same rule as the SDK's count for a worker, **the input of its last model call (input,
  cache write and cache read) plus everything it wrote** (`CallMeter` reads the main thread's stream
  and assistant usage, since a Codex route gives the input only at the end of a call; `writtenIn` is
  the turn's `output_tokens` on the SDK result; `Reply.spend`), carried on the `done` line, kept by
  the box's `Turn` and saved in the reply as `tokens`. The page adds the replies and the latest row
  of each worker (`chatTokens`), and shows nothing when there is no count, never a zero: **counting
  starts with the box release after beta.367**, so an older reply or box has none. **It is a size,
  not a bill**: the gateway's usage adds the whole input of every model call, so it is several times
  larger, and nothing here can match it for a worker (the runner sees no usage of a worker's calls).
  Read in Claude Code 2.1.287 (2026-12-14): a worker's `total_tokens` is its last call's input plus
  its output and holds only its own calls, so adding the workers under it counts nothing twice, and
  a turn's `usage` is the main thread only, so workers are not in a reply. beta.368 alone counted a
  reply as the sum of every call's whole input and output, which made a reply with a few calls look
  far bigger than a worker with many; a reply saved by a box on beta.368 keeps that number.
  **Every worker has a count, at any depth** (Less, 2026-12-14: "track any worker usage, regardless of
  the level"): the runner also keeps, on the top worker's part, `under: {<tool id>: tokens}`, the count
  of each worker below it with everything under that one (`WorkBook.spentUnder`, 200 entries at most,
  `underOf` in core; sent live with the workers), and a sub-worker's page shows `under[<its tool
  id>]` (`workerTokens` in `lib/chat-workers.ts`). Without it (a box before that release) the page
  falls back to what Claude Code wrote in the sub-worker's result, its own count plus those of the
  workers listed on its page. **A worker started by a worker answers with Claude Code's hand-back
  text** (`[Subagent hand-back] … The report follows:`, the report indented, then `agentId: <id> (use
  SendMessage …)` and `<usage>subagent_tokens: N …</usage>`; its `toolUseResult` carries no agent id
  there): the page reads the report, the worker id and the count from it (`handback`, `workerPart` in
  `lib/chat-words.ts`), so the sub-worker's page loads its own steps and shows its report, never the
  frame. A worker's steps are kept while they load only for the same worker (the steps of the worker
  above showed on a sub-worker's page), and a report equal to the last step's text shows once.
  **Cost, in dollars** (Less, 2026-12-14: "show usage spending in $ (for the model not using
  subscribtion)"): the Usage section has a Cost row, the real price of the chat's model
  calls, or on a worker's page that worker's with every worker under it. The price is the gateway's
  own (`model_calls.cost_micros`, null for a subscription, so such a chat shows no amount), and
  each call is recorded with its chat and worker: the chat's Claude Code sends `x-metro-chat`
  with every model request, the box relay passes a valid id on to gateway.metro.box
  (`chatHeaders` in `gateway/relay.ts`), and the gateway reads it only from a box
  (`callTags` in `apps/gateway/src/call-tags.ts`, never from an access key, and never sends it
  upstream) with Claude Code's own `x-claude-code-agent-id` and `x-claude-code-parent-agent-id`
  (`model_calls.chat`, `worker`, `parent`, migration `0059`, with the partial index `(owner, chat)`).
  The chat read answers `spend: {micros, workers: [{id, parent, micros}]}` or null (`chatSpend` in
  `@metro-labs/connectors/db/model-calls`, by owner, agent and chat, 500 workers at most; a failed
  read only logs and the chat shows without it; it is part of the read's `rev`), and the page adds a
  worker's own amount and those of the workers whose `parent` chain reaches it (`workerSpend`).
  **Usage per model** (Less, 2026-12-16: "we should show the model(s) and provider(s) used", "I
  dont know for a worker which model is used", then "the model should take 1 line, and we should
  show usage for each model. Combine usage and model on a new section", "It should also include sub
  workers (even on multiple levels)"): the sidebar's Usage section is three rows (Less,
  2026-12-16: "show 3 lines, Model(s) Tokens and Fee", "on the model line you show only the logo,
  but show the model on tooltip"): Models (Model
  for one), the logo of each model and provider at its usual size, the one with the most tokens
  first, each with a tooltip of the name, the provider and the tokens that model read and wrote,
  with the price after a dot when its calls were priced (`GPT · Codex · 1.2M · $0.84`,
  `usageWords`; a model with no logo shows its name). **A logo opens the page of the account its
  calls went through** (Less, 2026-12-19), `#/<org>/organization/models/<connection id>` (`ModelAccount`,
  where that account's usage windows and spend show): the same model through two accounts is two
  logos, each with its own link (`gathered` in `lib/chat-workers.ts` keys by account, else by
  provider, and model). A model an older api.metro.box named no account for keeps its tooltip and
  opens nothing; an account removed since shows "This account is gone". Tokens, the sum; and Cost, the sum in
  dollars, only when something was priced. A chat with no recorded model keeps two rows, Tokens
  and Cost. **Each value comes right after its label, on the left** (Less, 2026-12-18: "align
  everything to left", "next to label, not aligned like a column together"), 10 px apart.
  The chat's page sums every thread, so every worker at any depth; a worker's page sums that
  worker and every worker whose `parent` chain reaches it (`chatModelsUsed`, `workerModelsUsed` in
  `lib/chat-workers.ts`). The chat read answers
  `models: [{worker, parent, connection, provider, model, calls, tokens, micros}]` (`chatModels` in
  `@metro-labs/connectors/db/model-calls`: the calls of that chat that answered, `outcome = 'ok'`,
  so a model that only failed is not listed, grouped by worker, account (`connection`, 2026-12-19),
  provider and model, 500 rows at
  most; `tokens` is input, output, cache reads and cache writes together, `micros` the summed
  `cost_micros`, 0 for a subscription; a failed read only logs and answers none; part of the read's
  `rev`). The name is the one the composer showed when a message was sent with that model
  (`modelNames`), else the model id. It needs calls recorded with their chat: an older box names
  no chat, so its chats show no model and no amount. A part
  whose result is only Claude Code's background launch note (`Async agent launched successfully.`,
  saved by a box before 2026-12-03) has no result on the page (`workerPart` in `lib/chat-words.ts`), so
  it reads Working while its reply runs and Stopped after, never Done. Each opens its own page, `#/<org>/chat/<id>/worker/<tool id>`,
  read only (Less chose that over messaging a worker, which the Agent SDK cannot do directly): the
  task the agent gave, then the worker's own steps. **Both are
  `AgentReply`, the chat's own reply** (Less, 2026-12-12: "exact same style … reuse same component"):
  the agent's name, the time and "gave this task", the task as reply text; then the worker's title
  with Working, Done, Failed or Stopped as its label (`label`) and its face, the workers icon
  (`face`), its steps as the chat's cards, the live dot and running time while it works, and its
  report as reply text. **Every mark of a worker is the workers icon** (`agents`, IconAgents): the
  chat sidebar's Workers heading, a worker's card, the `SendMessage` and `ListAgents` cards and the
  worker's face.
  The steps come from Metro (2026-12-14, step 6, part C of `docs/SESSIONS-IN-DB.md`):
  `GET <api>/api/chats/<chat>/workers/<worker id>` (whoever may read the chat, and admins) reads
  `agent-<worker id>.jsonl` in the folder of the chat's session (`chats.session`) as the box saved it
  to Metro, the last 2 MiB (`workerParts` in `@metro-labs/core/chat-worker`), and only a worker of
  that chat's own session, so a chat never reads another chat's worker; 404 when the chat has no
  session yet, Metro does not hold that worker, or the id is not one. The page asks for a worker with
  an id, every 3 s while it works and once more when it ends, whether the box is up or not; a 404
  reads as no steps yet (the box saves a working session every 2 s), and then, as when nothing comes,
  it shows the worker's progress and its result from the reply; any other failed read says so under
  it. The box's `POST /api/chat/workers/<worker id>` with a chat ticket is gone (part C2): it answers
  404 like any unknown route, and the box reads no worker file for the page. The worker's report becomes its own text (`SubagentHandback` is not a step), and
  Markdown on the worker page never loads an image, as in replies. A worker row in a reply opens that
  page too; a worker's own nested workers stay plain rows.
- A connector call (`tool_call`) shows the connector's logo and name (the client's `connectorOfKey`
  over the connectors assigned to the chat's agent), and the tool. When mcp.metro.box answers
  `needs_approval`, the row shows one card per approval link in the answer whose listed approval is
  this row's own call (the same connector tool, and the same arguments when the box lists them; an id
  steered into a result for another call shows nothing), while the box still lists it as waiting: the same read as the agent's Home (`['approvals', base]`, `useChatApprovals` and
  `chatApproval` in `lib/agent-status.ts`). **The card reads the list at once** (2026-12-25, a video
  request showed no card for up to 30 s): when the row appears, when the saved reply takes its place
  and each time the tab is shown again, on top of the 30 s poll. It shows from any read since the row
  appeared or at most 15 s before; until one answers, the row has a placeholder line under it, and a
  read that failed says "Could not read the approval" with Retry. A shown card stays through a missed
  status or a later failed read, since the box checks every answer, and goes once a read no longer
  lists it. A box known to be offline whose list was never read shows nothing. While the
  call waits it has the hand mark, never the failure mark, and its detail says Result, not Error. The card takes its connector,
  tool and arguments from that listed approval and lists every argument under Everything in this
  call, like Home. Approve and continue answers it on the box (`POST /api/approvals/<id>`), refreshes
  that read and sends "I approved it (<id>). Go on." so the agent repeats the call with the approval
  id (the chat rules tell it to): at once when no reply holds the chat, else once that reply is saved
  (`holdGoOn` in `lib/chat-sends.ts`, posted from the watch's end). A failed answer keeps the buttons with
  the error under them; an approval that worked but whose message could not be sent says it was
  approved. A permission prompt inside a reply lists every argument too, and keeps its answer until
  the reply reports it. The card, and the approval on Home, show only to the person whose message
  the call works for (see the turn on the box above); in a shared chat the others see the row
  without a card.
- **Files on the page** (`components/discussions/ChatFiles.tsx`, `ComposerFiles.tsx`,
  `lib/chat-files.ts`, `lib/chat-uploads.ts`, the client's `api/chat-files.ts`). The composer has an
  attach button (the +, first in the row under the field) at once and whatever the box does
  (`filesAllowed`: only a box known to be older than `0.1.0-beta.343` hides it; picked files wait
  in the composer while the message cannot be sent). The web opens a file input that takes several
  files of any kind and also takes images pasted into the field (`lib/chat-pick.web.ts`); Android
  opens the system picker, which holds pictures, videos and files (`expo-document-picker`); an
  iPhone, whose file picker has no photo library, first asks Photos and videos
  (`expo-image-picker`) or Files (`lib/chat-pick.ts`). Chosen files are removable chips (name,
  size, a thumbnail for an image, a play icon for a video). A click on an image or a video opens it
  full screen before it is sent (Less, 2026-12-31; `PickedViewer.tsx`, the chat viewer's frame), and
  the arrows, keys and swipe move through the picked images and videos only. More than 5, or one over 64 MB, is refused with one sentence
  (`addPicked`). A box older than beta.410 refuses a send ticket with a file over 20 MB, so the page
  keeps 20 MB for one (`fileMaxOf`, 2026-12-21). Send works with files and no text. A send posts
  the files' name, type and size,
  keeps their bytes in memory under the ids metro.box gave (`holdSent`, paired by order and size),
  then the hand-over uploads them one at a time to the box (`PUT /api/chat/files/<message>/<file>`, send
  ticket in `x-metro-chat-ticket`, never in a url) before it starts the turn; an expired send ticket
  is renewed once per call (`…/messages/<id>/ticket`). Each file in the bubble shows its state (a
  spinner while it goes, dimmed while it waits, a red mark when it failed), the reply shows its
  placeholder line, and the composer stays held. A failed upload shows under the message with Try
  again, which uploads only what did not arrive. One upload run per message at a time, and a watch
  that finds one running never calls the message unanswered. A page that no longer has some bytes (a
  reload, or Try again pressed by someone else) uploads what it still has and starts the turn anyway;
  the files it could not send read "Not sent." in the bubble. A 409 on start only means a reply
  already runs. The bytes are dropped once the turn started; an image's local preview stays for the
  page's life, so the bubble never reloads it. Only `INLINE_IMAGE_TYPES` decide what shows inline
  (and which pasted files are taken); a file the agent shares is fetched only to draw its thumbnail
  when it is such an image, and nothing downloads or opens without a tap.
- **Showing files**: under the text in a person's bubble, and where a `file` part comes in a reply.
  An image (`INLINE_IMAGE_TYPES`) keeps its own shape, like Stage's (Less, 2026-12-13: a square
  picture was cropped to a rectangle): it is measured once read (`useImageRatio`, the kit's
  `getImageSize`) and its frame takes that ratio, 400 px wide or high at most. **The frame has its final
  shape before the image loads** (2027-01-02): from the file's own `width` and `height`, else from the
  shape this device remembers (`lib/media-shape.ts`, 200 kept); only an older image seen for the first
  time starts as the 240 by 180 frame. What it shows meanwhile is the file's blur, or a soft pulse
  when it has none (`ImageWait.tsx`), and the image fades in over it. The chat loads the small copy;
  the full screen viewer draws that copy at once and loads the image itself over it. A page with no server to read from
  draws every file as the still file card instead (see A public reader sees each file as a still
  file card). On the web a chat at its bottom follows
  when a picture or a video changes the page's height (`ResizeObserver` in `lib/chat-scroll.web.ts`).
  It is read from the box with the chat's view
  ticket (`GET /api/chat/files/<chat>/<file>`, renewed once on a 403), from a blob url on the web
  and, on a phone, from a file the app downloads straight into its cache (2026-12-13:
  `File.downloadFileAsync` into `chat-files/<file id>/<name>`, written as `.part` first, kept and used
  again while its size matches, two at a time like the web; `fetchHeld` in `lib/chat-file-view.ts`), a placeholder of that size until it has loaded; a tap opens it full
  screen. **There the person goes to the previous or next image of the chat, like on Stage**
  (Less, 2026-12-19; `ImageViewer.tsx`, `lib/chat-gallery.ts`, `lib/gallery-keys.ts`): every image
  of the people's messages and of the agent's replies, in the order the chat shows them (a reply
  being written where it shows, a reply posted later last, a file shown twice once), stopping at
  the first and the last, with no counter. On a computer the left and right arrow keys move (not
  while typing, not with a modifier) and two round arrow buttons sit at the sides, each hidden at
  its end (Stage has only the keys); Escape or a click closes. On a phone or a touch screen a
  swipe moves (Stage's numbers: 48 px sideways at least, one and a half times more sideways than
  up or down; one finger) and a tap closes; there is no zoom. An image still being read is a
  spinner in a frame the size of the view, never the previous image, and one that cannot be read
  shows the bubble's words with a tap to read it again. Any other file is Stage's file card (Less, 2026-12-12: the kit `Card`, 320 px wide, a 44 px raised tile with the file icon, the name in `xs` semibold and "ZIP · 134 KB" under it, `fileLine` in `lib/chat-files.ts`, no download arrow; the whole card is the button) that downloads on the web and **saves directly on an Android phone** (Less, 2026-12-13: "it
  proposes sharing the file, this is wrong"; `lib/chat-file-view.ts`): the first time an alert explains
  it and Android's folder picker opens once (Android 11 and later refuses the Download folder itself,
  so the alert suggests a folder inside it), the folder is kept (`metro.files.folder`, with Android's
  persisted access), and every later file is written there at once with a "Saved <name>" toast; a
  folder that is gone or no longer allowed is asked again. No new native module: the current dev
  client has no `expo-intent-launcher` or `expo-media-library`. iOS keeps the share sheet, which is
  where Save to Files lives. **A video or an audio file plays in the chat** (`ChatMedia.tsx`; by type
  `video/…`, `audio/…`, or by extension, since the box only types `.mp3` and `.mp4`: `mediaKind` in
  `lib/chat-files.ts`; a file still uploading stays a file card). **A video is read with its message, like an image**
  (Less, 2026-12-15, who chose it over a picture made on the agent's server, knowing each video is
  read again when a chat opens on the web): the file is read once
  with the chat ticket (to the cache folder on a phone, a blob address on the web), two files at a
  time like images. While it is read it is the file card of a file being sent (the 44 px tile with a
  spinner, the name, "MP4 · 19 MB"; a read that failed shows the alert mark and the reason in red,
  and a tap reads again), then the player (the kit's `Video` with the browser's controls on the web; on
  the phone the app's own play, seek and full screen controls, `ChatVideo.tsx` with
  `lib/video-player.ts`, since Android's own did not work in the feed; paused on its first
  frame, so one click plays) with its name, "MP4 · 17 MB" and a Download button under it. **The
  player only shows once the video's own shape is known** (400 px high at most), so the feed never
  shows a video in another shape: the player first measures out of sight (`unseen` in
  `ChatMedia.tsx`; after 4 s without a size it shows at 16:9), and the app keeps the shape of the
  last 200 videos it showed on the device (`lib/video-shape.ts`, `metro.video.shapes`), so a video
  seen before is drawn at once. An audio file is read only when Play is pressed (Play and Pause are the filled icons, `playFilled` and `pauseFilled`; Less, 2026-12-16); it is Stage's audio card (the file tile, the name, "3:12 · MP3 · 6.5
  MB", Download, then Play or Pause, a seek bar, the time and the playback speed). It starts at once
  when loaded. **Only one audio file is open at a time,
  and only from a tap** (2026-12-13, Less: opening a chat played every audio file already read, since
  the read stays in the query cache): pressing Play makes that file the open one, and the one before
  goes back to its idle card and stops. **It keeps playing across the app** (Less, 2026-12-30, "similar
  than on Whatsapp or Telegram"): the one player is `AudioStage.tsx`, mounted in `Screen.tsx`, never the
  message, and the card only reads and drives it (`lib/audio-stage.ts`). Play opens a bar above every
  screen, including the chat with the card. It stays there while loading or paused, even across pages.
  The bar (`AudioBar.tsx`, in `BannerFrame` with the offline banner, so it counts in `belowBanner`)
  has the file and chat names (a link back to the chat), Close and the same `AudioControls.tsx` as
  the card. Tap or drag `SeekBar` to move in the file, even while paused. The speed button cycles
  through 1x, 1.25x, 1.5x, 2x and 0.75x. Both sets of controls stay in sync on one `expo-audio`
  player without restarting it. A newly opened file starts at 1x. Close or the player's `didJustFinish`
  closes the bar and resets the card. Seeking to zero is not a finish. Sign-out, an organization switch
  and leaving a private chat (`leaves` on `FileSource`) also close the player. A video that starts
  pauses it. A video never starts by itself: it plays only from its own controls. **A video that plays keeps
  playing when its message leaves the page, in a small floating frame** (Less, 2026-12-16: "like in
  Youtube", framed, dragged and resized "like on X"; web only, a phone keeps the kit player inline,
  `ChatVideo.tsx`). **It is one video element that moves, never a second player**: a first version
  started a second player at the same second and the sound was heard twice (Less, the same day), and
  the web player keeps no position once its element is gone. So on the web every chat video is drawn
  by `VideoStage.web.tsx`, mounted in `Screen.tsx` beside the signed-in page, through a portal into a
  node the stage owns (`lib/video-stage.ts`); the message only holds a place (`ChatVideo.web.tsx`)
  and the node is appended into it. When the place goes while the video plays (a layout effect's
  cleanup, so before React removes it), the node moves into the floating frame in the same task, which
  keeps it playing; a paused video goes away with its message. When its message is on the page again
  the node moves back. The stage makes its own link to the file it already holds, so nothing is read
  again and the link outlives the message. One floats at a time. It closes from Close, at the end of
  the video, when another video starts, and at sign-out. **The frame** is the video alone with round
  corners, Close over its top left corner and Back to the chat over its top right. It starts at the
  bottom right, 320 px on its long side, above the composer on a chat page. A drag on the picture
  moves it (a press without a move plays or pauses; the bottom 56 px stay the browser's own controls),
  a drag on a corner resizes it in the video's shape with the opposite corner fixed, from 200 px on
  its long side up to the window, and it never leaves the window (`lib/floating-box.ts`). The place
  the person gave it is kept until the page is reloaded. A 404 says "No longer on the agent's server.", or "Not on the
  agent's server yet." while the message has no reply.
- **Model and effort** (2026-12-10, Less: "merge the model choice and effort choice from the composer
  together", then, after a large modal he found too big, design A of four compact prototypes inspired
  by Mobbin (Claude, Cursor, Perplexity); `ComposerControls.tsx`, `ModelPicker.tsx`, `ModelMenu.tsx`,
  `ChoiceList.tsx`, `MenuParts.tsx`, `ModelName.tsx`, the shared `Dropdown.tsx`, and in `lib/`
  `chat-choice.ts`, `chat-effort.ts`, `chat-model.ts`, `chat-model-menu.ts`, `chat-zdr.ts`,
  `menu-keys.ts`). What it replaced is in `docs/HISTORY.md`.
  - **What it is for.** Any member of the chat picks, for this chat only, the model the next message
    runs on and the effort (`ChatControls`: a chat's stored choice, `useChatModelChoice` and
    `useChatEffort`, or the home's own). The model is Default (no pick: the route's main model) or
    `{connection, model}` on an account of **the agent's own route** that is not signed out
    (primary, fallbacks and worker models; the gateway refuses any other). **The route is read from
    metro.box, not from the agent's server** (Less, 2026-12-16: the choice "should work when agent
    is offline, its just defining the model I want to use for next message"; `useModelRead` in
    `ModelName.tsx`: `GET /api/models`, the cache the Gateway pages use, turned into the box's
    shape by `agentModelSettings` in the client's `api/org-models.ts`: the agent's own route or the
    default, only the accounts that route names, an empty model filled with the account's own). A
    member without the gateway grant gets a 403 there, and only then the box's `GET /api/model` is
    read instead, as before. The effort is Default (no effort sent, so the gateway's main-thread level,
    `effort.main`: low, medium, high, max or As the agent asks), Low, Medium, High or
    Max; every model takes all five, the gateway maps them per provider, and the page knows no
    per-model effort. Both are kept per chat in this browser (`metro.chat.model:<chat id>`, JSON
    `{connection, model, seen}` or `{seen}` for Default, and `metro.chat.effort:<chat id>`; Default
    with `seen` 0 and the effort's Default store nothing), the chats
    home's choice becomes the new chat's (`keepModel` with `modelFor`, `keepEffort` with
    `effortFor`), and every turn the page starts sends both (`chatChoiceOf`, read when the turn
    starts: first message, follow-ups, Try again, the approval's Go on; the box passes them to the
    gateway as `x-metro-model` and `x-metro-effort`). The model a turn sends is the one the
    composer shows (`noteShownModel`), else the kept pick until the composer has shown one.
  - **The model the chat last used** (Less, 2026-12-22: "The model selector on the site or mobile
    app should always show the latest model used"; `lib/chat-last-model.ts`,
    `discussions/composer-model.ts`). In a chat with messages, the button shows the model of the
    latest message a person sent with one (never an aside), on every device and for every member,
    unless this person picked another model on this device after that message. A pick keeps how
    many messages with a model the chat had when it was made (`seen`), not a clock time, since the
    phone's clock and metro.box's can differ: it wins while no newer message names a model, and
    the next one (from anyone) takes over. A pick from before this change counts as made before
    any message. A message names its account since 2026-12-22 (`connection` on the sent model,
    the pick's or the route's); an older one is matched by its provider and model id against the
    model lists of the route's signed-in accounts, in the route's order (`sentPick`). The route's
    own model counts as Default. When nothing matches (account deleted or signed out, model no
    longer listed, setup not readable), the button shows what it showed before this change: the
    kept pick, else Default. Until the setup and the lists that decide it are read, the button is
    its placeholder, and while the chat itself loads (`ChatOpening`) the button is only the
    placeholder, so it never shows one model and then another. A new chat with no message keeps
    the pick of this device, as before.
  - **A pick that moves the agent to another program** (Less, 2026-12-22: "there should be a way
    to understand visually when I select a model that will trigger a switch of model"). Where a
    chat runs follows the model's account (`runtimeOf`, the page's copy of `runtimeSetupFor` in
    the daemon's `chat/runner-setup.ts`): a ChatGPT (`codex`) account runs in Codex and a Gemini
    account in Antigravity only when the box says it has a runner (`runner` on its model answer),
    every other account, and those two without a runner, in Claude Code; while the box has not
    said, a `codex` or `gemini` account is unknown and never shows a cue. The page compares the
    program of the model the chat last used (its latest message's account, else its provider)
    with the program of each model: in the menu a model that would move the agent shows a short
    secondary tag, "Switch", after its name and account; the row is read aloud with the whole
    move ("Switches to Codex", "Switches to Claude Code" or "Switches to Antigravity"). A row's
    name keeps its full width first (up to 70% of the row) and the account gives way, since the
    menu is 320 px wide and a longer tag cut names down to "GPT…". Once such a model is selected,
    a small info icon beside its name shows a tooltip (`switchTip`): "Next message: Codex. Chat
    history stays." It goes once the message is sent (the sent message becomes the chat's last
    model) or the pick goes back to the same program. No cue for a model of the same program,
    in a chat with no message with a model, on the new chat page, or for a person who only reads.
  - **Gates** (`choiceMode`): the button never depends on the box's state (offline, stopped,
    updating or not yet read, it is the full button), only on a version the box reported; below
    `0.1.0-beta.344` the read-only name as plain text, no chevron and no menu (`ChatModel`: the ZDR
    badge and the name); `0.1.0-beta.344` to `.352` the button, whose menu holds a read-only line
    (the route's model, then "Update this agent's server to pick a model per chat.") and the effort
    levels directly, with no Effort row and no flyout (`effortAllowed`); `0.1.0-beta.353` or later,
    or an unknown version, everything (`modelAllowed`). An unknown version never hides a feature,
    and a box older than beta.353 ignores a pick, so the page sends none.
  - **The button** (`ModelPicker`), at the end of the row under the composer, before Send: plain
    text, no pill: the logo of the model's maker (Less, 2026-12-16: "show the logo of the model also in
    composer", 18 px by his choice; `ModelLogo`, `modelSite` in the client's `api/providers.ts`: OpenAI
    for a GPT model, Claude, Gemini, Grok, Mistral or Qwen by the model id, whatever account serves
    it, else the provider's own logo; none when no model is shown), the green ZDR badge when the chat's model runs with ZDR, the model name,
    a middle dot, the effort word and a 16 px chevron. Kit `Text` `xs`; the name and the chevron in
    the kit's `text` colour, brighter than the dot and the effort word (`secondary`), and while the
    button is hovered or open the name and the chevron turn `link` and the effort word `text` (the
    `Dropdown` hands its lit state to the button's content). 32 px tall, 10 px and 8 px of padding,
    radius 8, `hoverColor` behind it only on hover and while the menu is open (only a custom menu's
    button stays lit while open). The name is the only part that shrinks (220 px at most); the dot,
    the word and the chevron never shrink, so the row never gets wider than the composer on a phone.
    The word is `effortShort`: the level ("Low"), or "Default" when the Gateway level is As the
    agent asks or unknown. Its label reads "Model and effort: GPT-6.2-Astra, Low (default)" (with ",
    zero data retention" and the caveat sentence when they apply; "Effort: Default" with no model
    part), it says `aria-expanded`, the badge's web tip is `zdrTip` (with the caveat about backup
    models and workers when one applies), and the focus goes back to it when the menu closes (web,
    no touch: the shared `Dropdown` does it for a custom menu, since react-native-web's own restore
    aims at the search field). Until the route and the list that names
    the shown model are known, it is one placeholder shaped like the text (`ChoicePlaceholder`: a
    line the name's width and a short one for the effort, 32 px tall, narrower at 720 px and
    under), then the whole button shows at once: never the name before the effort, never "Default"
    before the level is known. Once shown, the button stays: a later wait (a Retry that brings the
    route back, a pick whose list loads) draws the same placeholder lines inside it, so an open menu
    is never torn down. The shown model is the pick named from its account's list (`GET
    /api/models/<id>/models`, the Gateway page's list, kept 10 minutes), else the route's main model
    named like the Gateway page (`modelOrder`, `nameIn`). When the box's read fails, the button
    keeps a pick's name, else only its effort part; with no route, only its effort part.
  - **The model panel today** (Less, 2026-12-24: "I think D is best"; this replaces the menu's
    layout, header, account groups and effort row or flyout described below, whose rules on
    accounts, favorites and saving still hold): a 640 px panel on the right, a bottom sheet on a
    phone. `ModelRail` on its left has Favorites, one logo per model family (`familyOf`), then All
    models, which also holds families without a logo. The panel opens on Favorites. Search always
    covers every model and lights All models while there is text; clearing it goes back to the
    chosen place. There is no filter bar: older versions and models without credit are hidden, and
    "Show all" under the list brings them back until another place is opened. Rows show a logo only
    in All models. The effort levels are always visible at the bottom, one press each, and are
    absent for a model whose id names its level. Escape closes details, then edit, then search, then
    goes to Favorites, then closes the panel. Picking a model closes the panel on every screen (Less,
    2026-12-25), also when it is the current one; changing the effort or a favorite keeps it open.
  - **The earlier menu** on a wide screen (`ModelMenu` through the shared `Dropdown`'s anchored panel, a
    custom `menu` that gets the room `placement` leaves and the side it opened toward): anchored to
    the button, aligned to its end edge, above or below by `lib/menu-placement.ts`, 320 px wide, the
    kit dropdown look (`DropdownMenu`: `palette.border`, radius, shadow). From top to bottom: **the
    search** (36 px, `palette.bg`, radius 9, a search icon, "Search models", focused on open on a
    screen without touch; any click inside the menu gives it the focus back there, so typing always
    searches), with on its right, only when some signed-in accounts have ZDR on and others do not (so
    it would hide something), a small "ZDR" switch chip with the shield icon (off at every opening,
    not remembered; on, only the ZDR accounts are listed; its press target is the search's full
    height); **the ZDR line**, only when the chat's model runs with ZDR and a caveat applies
    (`zdrLine`: "Zero data retention (ZDR) is on for this chat's model. It does not cover the
    workers."); **the list**, which scrolls on its own (300 px at most, about 8 rows): every
    signed-in account's models in one list (`modelMenu`), under a header (the account's label, else
    the provider's name, with " · " and what tells twins apart: the email or plan, else "Account 1",
    "Account 2", never a secret; then the green ZDR badge) shown when more than one account is
    listed or the account has ZDR on, and under a ZDR header, when not searching, "Keeps no copy of
    prompts or answers."; each row the model's name (`sm`, never its id), "Default" on the route's
    main model, and on the right the context size from the list ("400K", empty when unknown) and a
    16 px check slot. The chosen row is the pick, else the Default-tagged row. There is no separate
    Default row: picking the Default-tagged model saves Default (null, follows the Gateway), any
    other row saves `{connection, model}`, the current choice saves nothing, and a model pick closes
    the menu. Only when the route's model is in no shown list (its account is signed out, its list
    failed, or the Gateway names an id the provider does not list) does one row for it come first,
    named like the button and tagged Default (`lead` in `modelMenu`), so a chat can always go back
    to Default; it waits for that list and the name, and never shows in a search or behind the ZDR
    filter. **Favorites** (2026-12-21): each row has a 16 px star after its context size, outlined
    on the row under the pointer (always on a touch screen) and filled on a favorite; pressing it
    adds or removes that model of that account (`favoriteModel`, at once on the page, put back if
    metro.box refuses). Favorites belong to the person, per organization, on every device
    (`GET`, `PUT /api/chats/view/favorites`, `chat_views.model_favorites`, 50 at most; a change
    reaches the person's other pages through the live stream like a list view change). When not
    searching, they come first under a "Favorites" header, in the order they were added, each
    with its account's name when more than one account is listed, and they leave their account's
    group (an account left with no row shows no header); a search finds them in their account with
    their star. A favorite whose account is signed out, hidden by the ZDR chip, failed to list or
    no longer lists the model is left out. **Their order** (2026-12-21) is the person's: a favorite
    row is dragged up or down like a pinned chat (the kit's sortable: a 6 px move with a mouse, a
    250 ms hold on a touch screen, no keyboard drag since the arrows move the menu's cursor). The
    page shows the new order at once and sends the whole list with every favorite the menu hides
    kept in its place (`orderFavorites`, put back if metro.box refuses); metro.box keeps the order
    of the favorites it has and puts any it was not sent after them, so a favorite starred on
    another device meanwhile is never lost. The whole list stays skeleton rows until the favorites
    are read (a failed read counts as none), and the Favorites section stays skeleton rows until
    the lists of its accounts are read, so no row moves after it shows. **States**: two or three skeleton rows under the header of an account whose list
    loads, "Could not list the models of OpenRouter." with a small Retry (`ListRead.retry`), "No
    model is listed.", "No model matches your search." (or "No ZDR model matches your search." with
    the chip on), "No account of this agent's Gateway route is signed in.", "Could not read this
    agent's models." with Retry, "No model is set up for this agent yet.", and skeleton rows, never
    an error, while the box read loads. Searching matches the model id and name in every listed
    account (`pickRows`, `matchModels`) and shows the results once every list has settled. Then a
    divider and **the Effort row**: "Effort", and on the right the value (`effortValue`: "Low ·
    default" when nothing is picked and the Gateway level is known, the picked word otherwise,
    "Default" for As the agent asks or an unknown level) and a chevron. On a screen with a pointer,
    resting on it for 150 ms (or clicking it) opens **the effort flyout**, so a pointer crossing it
    on the way to a model does not flash it, and moving the pointer back over the model list closes
    it 250 ms later unless the pointer reaches the flyout first: a second kit `DropdownMenu` beside
    the menu on the side with room (left of the menu when it opened toward the left, as under the
    composer), 212 px wide (252 px when the Gateway level is As the agent asks, so that tag fits; a
    level's word never shrinks) and bottom-aligned with the Effort row (the anchored panel lets this
    one custom menu spill out of its box, `overflow: visible`), with the levels Low, Medium, High
    and Max, the Gateway's level tagged "Default", a check on the level in use (the pick, else the
    Gateway's), and "Default is the level set on the Gateway page."; when the Gateway level is As
    the agent asks or unknown, a Default row comes first (tagged "As the agent asks" when that is
    the level) and no level is tagged (`effortRows`). Picking the Gateway's level saves Default,
    the current one saves nothing, and any pick closes the whole menu. **A Gemini model whose id
    already names its level has no effort** (Less, 2026-12-20: "Effort should not be here", over the
    Neon (Low) to (XHigh) rows; `levelFixed` in `chat-effort.ts`: provider `gemini` and an id ending
    in `-minimal`, `-low`, `-medium`, `-high` or `-xhigh`, such as `gemini-4-neon-high` or
    `gemini-4-hydrogen-tiered-xhigh`): while the chat's model (the pick, else the route's) is one,
    the menu has no divider and no Effort row, Left and Right do nothing, and the button shows the
    model name without the dot and the effort word, its label "Model: <name>". A stored effort is
    still sent and does no harm: `agy` refuses a level for such a model and keeps the model's own.
    A plain Gemini id (`gemini-4-neon`, `gemini-helium`) keeps the Effort row: `agy` applies it as
    its thinking level (`levelOf` in `agy-prompt.ts`). **A Gemini account shows in the menu only
    on a box that has a runner** (Less, 2026-12-20; `chatConnections` in `chat-model-menu.ts`):
    Google refuses Claude Code's requests, so a Gemini model answers only through `agy` in the
    runner (`docs/rules/MODELS.md`, Gemini). The box says so in `GET /api/model`'s `runner`
    (`true` when the runner's address and key are on the box, `RunnerSpawner.configured`), which
    the page reads from the box beside the organization's setup it takes everything else from
    (`useModelRead`, `withBoxRunner` in `chat-model-menu.ts`; until the box answers, or when it
    cannot be reached, the flag is unknown and Gemini shows); on
    `runner: false` the menu leaves Gemini accounts out and a Gemini pick already kept for the
    chat steps aside like a pick whose account left the route. A box that does not send `runner`
    (before beta.408) keeps showing them. The flyout belongs to the
    anchored panel on a screen with a pointer; every sheet (narrow web screens and the whole phone
    app) and any touch screen shows the levels in place, as below.
  - **On a narrow screen and on the phone** (the `Dropdown`'s `DropdownMenuSheet`, which moves above
    the keyboard): the same search, ZDR line, list (420 px at most), divider and Effort row in the
    bottom sheet, the search and the rows 44 px tall (the kit sheet size, also on any touch screen).
    Tapping the Effort row (on any touch screen too) turns the sheet into the effort page: a back
    row "‹ Effort", the level rows as in the flyout, and the note; the back row returns to the
    models.
  - **Keys** (web, screens without touch only: a touch screen has no key map, so the search's return
    key never picks; `useMenuKeys`, one capture listener on `window` while the menu is open, so the
    composer never gets them, which also swallows the `keyup` of a key it took, since
    react-native-web closes a modal on the Escape `keyup`; `menuKey` leaves alone keys held with
    Shift, Control, Alt or Meta, every key while an input method composes, Enter on a focused button
    or switch and Space on a focused button, and every key while the focus is in another dialog above
    this one; Space on the focused ZDR chip toggles it): Up and Down move a cursor over the model
    rows (it opens on the chosen row, and on the first result once the search has text), highlighted
    like a hover and scrolled into view, and a real pointer move over a row moves it there without
    scrolling; the cursor follows the model, not its place, so a list arriving above it never moves
    it to another model; Enter
    picks the row under the cursor, or only closes with none; Escape closes the flyout (or the effort
    page) first, then the menu; Left and Right step the effort one level through the flyout's order
    (Default first only when it is a row of its own), applied at once, and the menu stays open
    (`choiceStep`, `effortStep`). Rows are not Tab stops (`tabIndex={-1}`). Rows are radios and the
    chip a switch, and their state reaches a screen reader through `aria-checked` (react-native-web
    ignores `accessibilityState`); the button and the Effort row say `aria-expanded`.
  - **Gone and signed out**: a pick whose account left the route is cleared at once (the gateway
    would refuse it); a pick whose account is signed out shows the route's model on the button
    (`shownModel`), and the menu checks the Default row like the button, so picking it clears the
    resting pick. The page still sends that resting pick with a turn (`chatChoiceOf`), and since
    2026-12-14 gateway.metro.box no longer serves the route's model for it: the reply fails with
    an error that names the account and the message box (`pickedRoute` in `chat-pick.ts`).
  - **ZDR** (zero data retention): it belongs to an account (`zdr`, today only an OpenRouter
    setting an admin switches on the organization's Gateway page; gateway.metro.box then sends
    `provider.zdr = true`, so only ZDR endpoints answer), so the page marks accounts, never single
    models, and infers nothing for other providers; a model with a ZDR endpoint in an OpenRouter
    account where ZDR is off gets no mark. The page counts the flag only on an OpenRouter account
    (`zdrOn` in the client's `api/providers.ts`, the rule `pickRows` uses), since the gateway applies
    it nowhere else, even when the api stores one on another provider. The green badge (`ZdrBadge`:
    soft `palette.success` in the dark scheme, the kit's solid success badge in the light one, where
    the soft green text is too faint to read) shows on the button, the account headers, the
    read-only line and the read-only name, and a ZDR account lists only its models with a ZDR
    endpoint (`pickRows`). Workers use the worker route, else the pick, else the main route, so
    the caveat names the workers only when that one is not covered. Since
    2026-12-14 gateway.metro.box tries a pick alone, and no other model answers in its place
    (`planOf`, `docs/rules/MODELS.md`), but the caveat (`zdrCover`) still counts the route's own
    steps as a pick's backup models, as before that day, so it can name backup models a pick
    never reaches. **`lib/chat-zdr.ts` mirrors the gateway's chain rules and must change with
    them: `packages/inference/src/plan.ts` (`leadOf`, `chosenChain`, `planOf`), `chat-pick.ts`
    (`pickedRoute`), `fallback.ts`
    (`chainOf`) and `model-config.ts` (`helperSetup`).**
  - **While work runs**: a model or an effort changed while workers or a post of the chat still
    run applies to the next message all the same (see Effort and model under `metro chat` and the
    chat session), and only once that work ends on an agent's server older than the release of
    2026-12-16. The page says nothing about it either way (Less, 2026-12-16).
- **Subagent rows**: a tool part named `Agent` or `Task` is a subagent (`subagentRow` in
  `lib/chat-words.ts`). Its row is named by the input's `description` (else "Subagent"), not in the
  tool font; while it runs, "N steps · <latest step>" (the part's `steps` and `now`, live), or
  "N steps · <latest note>" when the part carries a `thought` (one line, secondary, its `**bold**`
  title drawn bold and other marks read as plain words, `noteSpans`; a note of marks and spaces
  alone counts as none, so the row keeps its last tool; the worker's page writes the
  same words plain), and, on
  the right, the chat's pulsing dot (never a spinner; any running tool row has it, `RunningFor` in
  `discussions/ActivityDot.tsx`) after how long the worker has run, counted every second (Less,
  2026-12-12). That time is the live worker's `since`: the box stamps a worker the first time the
  chat process reports it (`ChatLive.workers`, epoch ms on the box's clock, kept while the worker
  keeps being reported, a new one when it comes back), so it survives a page reload; a box without
  it shows the dot alone, never a guessed time. The worker's page shows the same dot and time before
  its progress line. Pressing it opens the worker's page (see Workers) instead of the tool detail.

## Mentions and words between people (2026-12-16)

- **A person is mentioned by typing `@` and their name**, like on Stage. The text keeps `@Name`
  as written; nothing else is stored in the text. One rule finds the mentions, shared by the page,
  api.metro.box and the tests (`@metro-labs/core/chat-mentions`, `mentionSpans`): an `@` at the
  start of the text or after a space, followed by a known name (letter case ignored, the longest
  name first), and then anything but a letter, a digit or `_`.
- **api.metro.box decides who is mentioned, never the page** (`chats/mentions.ts`, `mentionable`):
  the chat's agents (by the name of the row, so an agent with no name cannot be mentioned) and the
  people who can see the chat (its starter and members, or every member of the organization when
  the chat is shared with it, 2,000 at most), never the writer. The mentions it found are kept in
  the sealed body as `mentions: [{id, name}]` (20 at most) and answered with the message.
- **A message that starts with a mention of a person, and mentions no agent, is said to that
  person: no agent answers it** (`isAside`). It is kept with `role = 'aside'`
  (`0060_chat_asides`), so everything that counts a person's message to the agent (the places
  waiting, the chat's `working` state, `markAnswered`, a new send ticket, the agent's reply) leaves
  it alone: Try again and a reply to it are 404. The first message of a new chat is never one. The
  page reads it as `{role: 'user', aside: true}`; the wire also says `answeredBy: <its own id>`, so
  a page loaded before this never shows it as waiting.
- **The page hands such a message to nobody**: no turn starts and no reply shows under it
  (`pendingRun` skips it). Its files still go to the agent's server with the send ticket
  (`handAside` in `lib/chat-handover.ts`), so the other people can open them. That ticket cannot
  start a reply on any box, old or new: api.metro.box signs it over another text than the message's
  (`postMessage`), and a box refuses a text that is not the one signed.
- **The agent reads those messages with the next message a person writes to it.** When
  api.metro.box makes a send ticket (a new message, or Try again), it gathers the messages said to
  other people since the previous person's message to the agent (`contextBefore`: the newest 8,
  each text cut to 2,000 characters, 24 KB in all, a file as a `[file: name]` line) and answers them
  as `context`, a JSON string of `[{name, email, text}]`, whose SHA-256 is the ticket's `ctx` claim.
  The page sends `context` to the box with the turn; the box takes it only when its digest is the
  ticket's (`asidesOf` in `chat/api.ts`; anything else is dropped with a warning and the message
  goes alone), and the turn line carries `asides`. `metro chat` puts each one before the message as
  `<chat-message from="…" email="…" aside="true" verified="true">` (`asideText`), with the same
  escaping as a message, and `CHAT_RULES` says not to answer or act on it. A box older than this
  ignores `context`, so its agent sees only the messages written to it.
- **On the page** (`discussions/ComposerMentions.tsx`, `lib/mention-menu.ts`): typing `@` at the
  start of the field or after a space opens the kit's `DropdownMenu` above the composer, 260 px
  wide, with up to 6 people (picture and name), the agent first; names that start with what was
  typed come before names that only contain it. Up and Down move (and wrap), Enter or Tab picks,
  Escape closes, a click picks without taking the focus from the field. A pick writes `@Name` and
  a space. A new chat's composer has no such menu (nobody else is in the chat yet). In a message a
  mention is the name in blue (`useMentionColor`: the kit's `blue-300` on dark, `blue-500` on
  light), with no underline and no link; `mentionMarkdown` marks it, and never inside code. A
  message still being sent is coloured from the people the page knows.

## Naming another chat with `#` (2026-12-28)

Less: "exactly like on stage.box where I can type # and some autocomplete dropdown come with the
list". Step 2 of `docs/METRO-WORKERS.md`. It needs no update of the agents.

- **What is stored** is a link in the text, `[#Title](https://metro.box/#/<org>/chat/<id>)`, one
  shape for the page, api.metro.box and the tests (`@metro-labs/core/chat-links`). The title loses
  what would break the link (brackets, parentheses, backticks). Only that address with a name that
  starts with `#` counts; any other link is left alone. The agent reads the title and the id in the
  message. Naming a chat sends nothing there.
- **The field shows `#Title`, and keeps the link** (`lib/chat-link-text.ts`, `use-wire-text.ts`):
  the composer's text, its draft and what it sends are the stored form; only the field and its menus
  see the short one. Changing the name in the field makes it plain text again.
- **The `#` list** (`useSiblingChats`): the chats of the same agent and the same project that the
  person can open, the newest first, 6 at most, with the keys of the `@` list. A chat without a
  project has none; a new chat has one when its project is chosen; a private chat has none.
- **api.metro.box writes the title of now on each read** (`withTitles` in `apps/api/src/chats/links.ts`),
  in messages and in replies, so a renamed chat shows its new name on every page and phone. **A
  reader who cannot open the chat gets `a chat you cannot open` instead of the link**, and so does
  everyone once it is deleted. A guest and a reader of a public link never get a title. The list's
  preview says `#Title`, or `another chat` when it is not in the reader's own list, and the first
  title of a new chat always says `another chat`.
- **Two answers carry the stored text**: Try again (`text` beside the ticket, since the ticket is
  signed for that text) and the asides signed into a message's `context`. The page sends them to the
  box and never shows them.
- A name inside a chat's title mentions nobody and never makes an aside (`wordsOnly`).

## A link to one message (2026-12-31)

Less: "There should be a way to share a message from a chat, so it load that message, similar than
sharing a msg in Discord. That option should appear when right click on a message".

- **The link** is the chat's address with the message after it,
  `https://metro.box/#/<org>/chat/<id>/message/<message id>` (`lib/message-link.ts`), and
  `metro://<org>/chat/<id>/message/<message id>` on the phone. The id is the stored one, the same for
  every member. A message still on its way and a reply still being written have none, so their menu
  has no **Copy message link**. A guest, a reader of a public link and a private chat have none either.
- **It opens the chat, reads earlier pages until the message is there, goes to it and lights it for
  2.5 s** (`lib/use-linked-message.ts`), with the paging and the jump of Search in the chat
  (`lib/use-earlier-messages.ts`, `useFeedPlace`). A line above the composer says while it looks, when
  a read failed, and when the message is not in this chat (`LinkNotice.tsx`); the chat stays usable.
- **The address keeps the message**, so a reload, a sign-in and going back to it from the plain chat
  land on it again; coming back from a worker does not move the chat. The same link opened again on
  its own page jumps again and adds nothing to the history (`askMessage`). The kept screen of
  the phone drops the message.
- **It gives no access.** The page asks for the chat and its earlier messages only
  (`GET /api/chats/<id>`, `GET /api/chats/<id>/messages`), both behind the check of opening the chat,
  and looks for the message in what they return: the message id is never sent. Who cannot open the
  chat gets the page of a chat they cannot open.
- In a message, a bare link of that shape opens in the app, and `[#Title](<message link>)` counts as
  the chat's `#` link and keeps the message.

## Routines made on metro.box (2026-12-18)

A person adds a routine on the Scheduled page: an agent, a name, what the agent does (a message), and
when (every hour, day, week or month, with a time and a time zone). **api.metro.box keeps the
schedule and starts each run** (Less, 2026-12-18: "metro.box starts it"), so no server release was
needed: a run is an ordinary chat turn, started the way the page starts one.

- **Storage** (`0067_routines`): `routines` (title and prompt sealed like chat text, the rule as
  JSON, `enabled`, `paused`, `next_at`) and `routine_runs` (one row per run, keyed by the run's
  chat). The rule and its next time are `@metro-labs/core/routine` (`routineRuleOf`, `nextRun`,
  wall clock times in the rule's time zone, the day of a month is 1 to 28).
- **A run** (`apps/api/src/routines/runs.ts`): a timer every 30 seconds claims the due routines
  (20 at most, `for update skip locked`, so two copies of the api never run one twice), moves each
  `next_at` forward first, then for each one makes a chat (made by the routine's maker, open to the
  whole organization to read, titled like the routine), puts the prompt in as the first message,
  and calls the agent's server: `POST https://<host>/api/chat/turns` with a send ticket and a
  10 minute sign-in token, both made for the maker. **A run acts only with the maker's rights**:
  the ticket says whether the maker is an admin today, nothing is stored, and a maker who left the
  organization pauses the routine (`paused: maker_left`); an agent with no server pauses it too
  (`no_server`). **The token is marked `use: run` and opens nothing else**
  (`RUN_TOKEN_USE` in `@metro-labs/http/user-token`): `verifyToken` and `bearerSession` refuse a
  token with a `use` claim unless the caller takes runs, so api.metro.box and every other service
  refuse it; a box takes it only on `POST /api/chat/turns` and `/api/chat/live/stop` (`takesRuns` in `routes/bearer.ts`),
  and it always carries the role `member`. A server older than that check ignores the claim, so
  there the token is an ordinary member token for its 10 minutes. The call goes through the safe egress (https, public addresses only, 20 s).
  Plain http to `localhost:<port>` exists only behind `METRO_LOCAL_AGENTS=1`, for a local stack,
  and the api warns at boot when it is on.
- **The state of a run**: `starting`, then `running` once the server took the turn, then the state
  of the agent's reply (`done`, `error`, `stopped`), written when the box saves the reply to the
  first message (`saveReply`). A server that refused or did not answer makes the run `failed`,
  with fixed words and an error reply in the chat. A run still `starting` after 10 minutes or
  `running` after 130 reads as failed. A missed time is not caught up: after an outage the routine
  runs once, then follows its schedule.
- **Who**: every member sees the organization's routines and reads their runs; only the maker or
  an admin changes, pauses, runs or deletes one. 100 routines per organization, the last 200 runs
  of each are kept, and Run now waits a minute after the last run.
- **A run's chat shows only in the routine's history**: `visibleChats` and `chatsStartedBy` leave
  out every chat that has a `routine_runs` row. It opens at `#/<org>/chat/<id>` like any chat, and
  the maker can go on writing in it. Deleting a routine deletes its run chats.
- **Routes**: `GET`, `POST /api/routines`; `GET`, `PATCH`, `DELETE /api/routines/<id>`;
  `POST /api/routines/<id>/run`.
- **The page**: `components/scheduled/` (`OrgScheduled` lists these with the routines each server
  keeps, `EditRoutine.tsx` is the new and edit form, `KeptRoutinePage.tsx` the routine with its
  runs), at `#/<org>/scheduled/new`, `#/<org>/scheduled/<id>` and `…/<id>/edit`. An api without
  the routes (404) reads as no routine, so the page still lists the servers' routines.
  An agent's Scheduled tab lists that agent's routines too, with a New routine button
  (`#/<org>/scheduled/new/<agent id>` opens the form with that agent chosen).
- **The Memory routine** (2026-12-18, `routines/memory.ts`, `db/memory-routines.ts`): the same
  30 second timer first makes one routine named Memory for every agent with a server that never
  had one (`agents.memory_routine_at` is null; set in the same transaction as the insert, so two
  api processes never make two), every day at 00:mm UTC (the minute comes from the agent id, so
  the agents do not all start together), made for the organization's oldest admin; an
  organization with no admin waits for one. It is an ordinary routine: its message
  (`MEMORY_PROMPT`) asks the agent to call the `memory_routine` tool of the chat session and to
  answer what it reported, and to answer only that the server needs an update when it has no such
  tool. Anyone who may manage it changes, pauses or deletes it; **a deleted one is never made
  again**, and an agent moved to another organization gets a new one there (the move clears the
  mark and drops the old routines). What the tool runs on the server: `docs/rules/BOX-USERS.md`.

## Live notices from api.metro.box (2026-12-18)

Each signed-in tab holds one Server-Sent Events stream from api.metro.box that says only what
changed, never what it says, and the page re-reads exactly that at once (`apps/api/src/live/`, the
client's `api/live.ts`, the page's `lib/live-updates.ts`). Without a stream the page falls back to
its timers (an open chat every 10 s, the chat list and approvals every 30 s, routines every 15 to
30 s).

- **The route** is `GET /api/live` with the bearer in the `Authorization` header like every api route,
  never a token in the address (the page reads it with fetch streaming, the same reader as the reply
  stream, `readEventStream`). A run token (`use: run`) or a token with no organization is a 401. The
  stream belongs to the organization of the token, so it follows the tab: a tab that switches
  organization closes its stream and opens one with the new token (`subscribeAccountScope`), and its
  queries are dropped as before (`dropStaleQueries`).
- **The notices** are one JSON line each: `{t: 'chat', chat}` (that chat changed: a message, a reply
  or a post the agent saved, a rename, a change of members or sharing, tags, workers starting or
  stopping, a deletion, a new chat), `{t: 'chats'}` (the person's own pins, pin order or list view, sent
  to that person's other pages only), `{t: 'approvals', agent}` (an approval of that agent was asked or
  answered through mcp.metro.box), `{t: 'access'}` (a person's own access approval) and
  `{t: 'routines'}` (a routine changed or a run started or ended; every member reads routines). A notice
  never carries a title, a text, a name or a tool.
- **Who is told**: a chat notice goes only to the people who can read that chat (`chatReaders` in
  `live/readers.ts`, the same rule as `openChat`: its starter, a member, a role it is shared with, or
  everyone when it is open to the organization; an admin is not told about a private chat they cannot
  open). When access is taken away or the chat is deleted, the people who could read it just before
  are told too (`changeChat` and `removeChat` pass the chat as it was), so their list drops it. A
  person never learns that a chat they cannot read changed. An approval notice goes to the admins and
  to the members who may answer that connector or memory collection (`mayAnswer`), an access notice to
  the person who asked and the admins, as the lists themselves are filtered.
- **Where changes come from**: api.metro.box runs one copy at a time, so the chat, tag, routine and
  agent reply routes tell an in-memory hub (`LiveHub`) right after they write; chat notices are gathered
  for 50 ms, so a burst is one read. Approvals are written by mcp.metro.box, another process, and
  PgBouncer's transaction pooling rules out LISTEN/NOTIFY, so while at least one stream is open one
  query a second reads the `mcp_approvals` rows of the organizations with an open stream that were
  asked or answered in the last 15 s (`watchApprovals` in `live/approvals.ts`; a row is told once per
  state). No stream open, no query.
- **What a box holds is not covered**: the approvals the agent's own server keeps (Claude Code prompts
  and videos, `GET /api/approvals` on the box) are written by no service of Metro's, so the
  page keeps polling them every 30 s, and an approval card in a chat also reads them when it appears and
  when the tab is shown again. An approval mcp.metro.box asked for a box's agent re-reads that
  box's list 2 s after the notice, once the box had the time to fetch it. A guest's or a public page
  (`/api/shared/chats/<id>`) has no stream and keeps its poll.
- **Limits**: 8 streams per person (counted across organizations) and 2,000 in all; past either, a
  429 and the page keeps polling. A comment `: beat` every 15 s keeps proxies from closing a quiet
  stream (the page drops a stream silent for 40 s). The stream ends when the access token expires (10
  minutes), and at sign-out (`POST /api/auth/logout` closes every stream of that session); the page
  opens the next one at once with a fresh token, within a second plus a random spread after a stream
  that lived (so a deploy does not bring every page back in the same instant), and waits 2 s doubling
  to a minute after one that failed. A 401 or a changed account stops it.
- **Nothing is lost between two streams**: when a stream opens, the page re-reads every query the
  stream covers whose answer is older than the moment it asked for that stream (`refreshMissed`), so a
  change made during a reconnect, a deploy (the hub lives in memory, and two copies run for a moment
  while one replaces the other) or a 429 still shows. The timers stay as a safety net: every minute
  for the open chat, the chat list, approvals of agents without a server, access approvals and
  routines while a stream is open (`useLivePoll`, `SAFETY_POLL_MS`), their old pace when none is.

## Private chats that leave no history (2026-12-26)

Less asked for a chat that works like Claude.ai's incognito chat: not stored on the server, no trace,
usable like a normal one. The Private toggle on a new chat needs a box on beta.423 or later
(`PRIVATE_CHAT_SINCE` in `apps/app/src/lib/private-chat.ts`) and is for members, never guests.

- **Metro keeps no row for the chat**. `POST /api/chats/ephemeral` (`apps/api/src/chats/ephemeral.ts`) only signs a
  ticket (`act: ephemeral`, 15 minutes) and a `renewal` proof that lets the same person renew it for the
  same chat. The chat is in no list, and has no title, tags, unread mark or push.
- **It looks like a normal chat** (Less, 2026-12-27; `discussions/PrivateChatView.tsx`): the top bar, feed,
  composer, sidebar and worker pages are the normal chat's own components (`ChatBar`, `ChatLayout`,
  `WorkerStack`). The top bar has the ghost, "Private chat", the sidebar button and Leave. The only
  notice is the tooltip of the Private toggle (Less, 2026-12-28). The sidebar shows Members (the agent and the person, with no pencil),
  Workers and Usage, and its filter lists only those three. Usage is the normal chat's
  (`ModelUsage`): the page adds the replies' and the workers' token counts, and the models with their
  cost come live from the box (Usage below). An agent whose box sends no `tokens` with a finished reply
  counts its workers only.
- **A worker opens in memory** (`HeldWorkerContext` in `lib/worker-nav.ts`): the address does not change,
  so the browser's Back leaves the chat, and the arrow goes back to it. A worker can be stopped. Its steps
  are not shown, because metro.box has none for a private chat. Where the feed was read is kept in memory
  too (`useHeldPlace`).
- **The page holds the chat in memory** and sends what was said again with each message, the newest
  200,000 bytes (`packages/client/src/api/chat-ephemeral.ts`). Leaving, closing or refreshing clears it;
  a page the browser brings back from its back/forward cache reloads.
- **The box closes it**: the page posts `/api/chat/ephemeral/<chat>/close` with the ticket alone, a plain
  request with no sign-in header, so no preflight can lose it while the page goes away. The ticket is
  signed and names the chat, and closing is all it can do without a sign-in. A chat nobody watches for
  10 minutes is closed too (`chat/private-chats.ts`). A closed chat answers 410.
- **Each runtime works in a temporary home** (`private-home.ts` in the SDK runner,
  `<tmp>/metro-private-<pid>-<id>`) deleted when the process ends; one left by a crash is deleted when the
  next private chat starts. Files sent or shared are in `_ephemeral/<chat>` of the chat files, deleted at
  close and at daemon start.
- **Tools**: memory is read only, and rename, tags and videos are refused. Everything else works.
- **Usage is kept, never content** (Less, 2026-12-27: "We should store model / token usage, even for
  private chat. But dont store any answer / content"). The gateway writes the same `model_calls` row as
  for a normal chat, for the main thread, the workers and every runtime: organization, agent, account,
  provider, model, effort, outcome, tokens, cost and times. So it counts in the organization's and the
  agent's usage. The row names no person, like any row of a box, and nothing that groups it with the
  chat's other rows: the gateway gets the people but no chat id (`knownChatHeaders` in
  `gateway/relay.ts`), and a box's row with no chat keeps no worker id (`callTags`).
- **The open chat shows its models and cost from the daemon's memory** (`gateway/private-usage.ts`): the
  gateway answers a box's call that names no chat with the id of its row (`x-metro-call`). The daemon
  keeps that id with the chat and the worker, reads the row back 1 s after the answer
  (`POST /v1/calls` on gateway.metro.box, 5 tries), adds it up per worker, provider and model in `ChatLive`
  and drops the id. The page reads the sums as `models` of the live view. They go when the chat closes;
  a daemon restart starts them again. A model there names no account, so its logo opens nothing. With an
  older box or gateway the section says tokens only.
- **Logs**: the daemon logs `private` in place of the chat id. The runner leaves out what a provider or a
  session said when it failed (the person still reads it in the reply), and no log line names a file
  sent or shared.

What stays: what the agent was asked to do outside the chat (a file it wrote, a message it sent, a saved
skill), a connector approval with its preview, the connector call log (tool and outcome, no content), and
whatever the model provider or a connected service keeps under its own terms.

## What private does not cover

This section is about a normal chat that is not shared.


A chat runs as the agent, with the agent's tools, on the agent's box. Its transcript is a file in the
agent's home: an admin with the Terminal or Files can read it, the agent can read it when someone asks
it to in another conversation, and the daily memory routine may file facts from it into the agent's
memory, which members can read. Private means other members do not see the chat on metro.box. A
chat an admin made public, or shared with a guest, shows every message and every tool result in it
to those readers, and a guest who writes makes the agent work on its server like a member does. A
connector approval or a video the chat's work asks for is the asker's only (since 2026-12-04), but
in a shared chat the tool row with its arguments and the approval link stays visible to every chat
member (see the turn on the box above).

## Local test

A local stack (own Postgres, api, daemon and app on this Mac) needs `METRO_API_HOST` on the api
(the host it checks agent signatures against, like `METRO_MCP_HOST`) and `METRO_API_URL` on the
daemon (where it sends its signed requests), plus `METRO_AUTH_BASE` for the sign-in keys.

## Live browser (2026-12-30)

- Claude, Codex and agy use `browser` on the daemon's chat MCP session. The session must name a
  live turn stream for exactly one member who can write. The tool is not offered in temporary
  private chats or outside a chat. The agent can open or navigate to a public page, take a text
  snapshot for fresh refs or a screenshot, click, type, press a key, scroll, wait, go back and
  close. Page content is untrusted. Never sign in or enter secrets: the screen is visible to the
  chat, including invited guests. The agent is the only driver.
- The browser belongs to that chat, stream and writer. Two chats on a box can have one each.
  A close, stream exit, five minutes without a tool action, loss of write access, deletion of the
  chat or daemon shutdown closes it and removes its temporary profile. The signed
  `POST /api/agents/chats/browser` asks api.metro.box about the current writer or a signed reading
  ticket. The daemon checks before actions and checks open browsers and viewers every 15 seconds.
  A failed check closes access. A public link gives no ticket. A guest needs a guest ticket and a
  current seat, even for a chat with a public link. Readers and guests watch, never drive.
- The live reply carries just a browser id. Starting with box `0.1.0-beta.439`, the app exchanges
  a matching `view` or `watch` ticket and bearer at `POST /api/chat/browser/tickets` for a one-use
  path, good for 30 seconds. The box checks access again on `ws /api/chat/browser/<ticket>` before
  sending anything. The app obtains a new ticket at expiry. Keep upgrade paths out of logs.
  Text frames carry the title and URL without query or fragment. Binary frames are JPEGs. Only
  a text `ok` is accepted from the viewer. One frame can be outstanding per viewer; after an
  acknowledgement the newest replaces any skipped frames. The first viewer starts the screencast
  and the last leaving stops it. No video, browser arguments or page results in chat messages.
  Ordinary model session transcripts are separate: a requested snapshot or screenshot is tool
  output for the model, not a private way to handle sensitive data.
- JPEGs have no mouse, so the app draws one over the picture. The box sends a text frame
  `{ cursor: { kind, x, y, width, height } }`: `kind` is `move`, `click`, `type` or `scroll`, and
  the point is in page pixels of a `width` by `height` viewport. It never holds typed text or
  anything from the page. The point is the one used for input: the click, the middle of the field
  that gets the text, or the wheel. Nothing is added to the web page, so sites and the agent's
  screenshots do not see it. When someone watches and the point changes, the box waits 200 ms
  before the input so the cursor arrives first. A late viewer gets the last point as a `move`. One
  whose socket is backed up (`bufferedAmount`) gets only the newest once it has its picture; Bun
  1.4.0 counts just what queues past about 20 MB, so there it gets every point, in order. The point
  stays after a navigation, as a mouse does. An older app ignores these frames. With an older box,
  which does not send them, the app shows no cursor.
- A scroll turns the wheel where the cursor is, or in the middle of the viewport when there is no
  cursor or it is outside. It must scroll the main page: the document, or the largest scrolling
  area when the document cannot scroll. When something at that point would take the wheel (a
  scrolling box or panel, an iframe, a number field, or a map with `touch-action: none`), the wheel
  turns in the middle, or else at the nearest point where the main page scrolls. A widget that
  takes the wheel without `touch-action: none` is not detected.
- Chromium confirms a wheel or a key before the page has moved. So a click, typing or a scroll
  first waits until its point is the same two frames apart, for one second at most in all, and a
  click checks it again just before it presses.
- Linux boxes need sandboxed Chromium and its system libraries. Use the image's Chromium or
  install a compatible Playwright Chromium headless shell in the agent's own cache as `agent`
  (`bunx playwright install chromium --only-shell`). No installation runs from the daemon.
  Chromium runs as `agent` with a dedicated profile and debugging pipe, not a TCP debugging port.
  HTTP and HTTPS use the usual ports only. The loopback SOCKS proxy checks every destination,
  including redirected requests and subresources, and connects to the checked public IP. Downloads
  and file pickers are disabled. Keep Chromium sandboxing and the box's network isolation enabled.

## Phone browser (2026-12-31)

- `phone_browser` drives a browser in the Metro phone app, with the person's own signed-in
  sessions, and behaves like Claude's Chrome extension. It is a tool of its own, apart from
  `browser`, so its permission is set apart. The actions and their fields are one table
  (`SHAPES` in `@metro-labs/core/phone-browser`), read by the daemon and again by the phone.
- **The connection.** The phone browser opens by itself when the agent calls it while the person who
  asked has the chat open in the app, once per message so Stop holds (`usePhoneCall`), or from Phone
  browser in the chat's menu. A call waits 20 seconds for the phone to connect. After Stop, calls for
  the same message fail at once, and the next message may open it again. The app exchanges its
  bearer and a `view` chat ticket at `POST /api/chat/phone-browser/tickets` for a one-use path, good
  for 30 seconds, and opens `ws /api/chat/phone-browser/<ticket>` to the box. A watch or guest
  ticket is refused. One phone per chat, the newest wins. `browser/phones.ts` sends one command at a
  time with an id. The phone says it is busy every 10 seconds, so 30 quiet seconds or six minutes in
  all end the call. A phone that leaves fails the call at once, with what to ask the person.
- **Whose phone.** A call drives only the phone of the one member the turn works for. Write access
  is asked again before every call and every 15 seconds. Never a guest, another member's phone, a
  temporary private chat or a chat outside Metro.
- **The rules hold on the phone** (`packages/client/src/phone`), whatever the box sends. The host is
  checked before every step and again before an answer leaves. A new host asks Allow once, Always
  allow on this site, Read only or Don't allow. Always is kept on the phone per account and agent,
  under Sites in the browser's menu. During Take over or a question nothing runs and nothing is
  read. Only `http` and `https` on the usual ports and public hosts load (`core/public-host`, also
  behind `egress.ts`). App links, downloads, camera, microphone and location are refused. A name that
  resolves to a private address is not detected.
- **Secrets.** The agent never reads or fills password, one-time-code and card fields, and they are
  covered in a screenshot. So are frames that look like payment or sign-in, which it cannot tap
  either. The fields are recognised by type, `autocomplete`, name and label, in a few languages.
- **Final steps.** A button whose label says buy, pay, send, publish or delete, or a submit in a form
  with card fields, asks on the phone even on an allowed site. This is a best effort, not a
  guarantee: labels and languages vary.
- **The page driver** (`phone/page/*`, bundled into `page-script.ts` by
  `bun scripts/page-script.ts` in `packages/client`; a test fails when the bundle is stale). It
  shares its world with the page, which can forge its answers, so an answer reaches only the tool
  result, bounded and marked as untrusted. It reads open shadow roots, never another site's frame or
  a closed root, and the snapshot says so. After each step it waits for the page to settle and
  answers with what changed, so the agent needs no second call. After a tap it also waits for the
  click: Android holds it back on a page that zooms, after the page already showed the press.
- **Pictures and taps** (`apps/app/modules/phone-page`, a local Expo module). On Android a
  screenshot is `PixelCopy` of the WebView's own rectangle when it is wholly visible with nothing
  over it, else `WebView.draw()`; a page with drawn content (canvas, video) is brought into full view
  first. `react-native-view-shot` always draws the view, so it misses such content. A blank picture is
  an error, never an answer. The JPEG is bounded on the phone and checked again on the box. Taps and
  drags are Android touches, which sites trust; iOS uses the page script. A screenshot's id carries
  its tab, page, scroll and size, and its coordinates are refused once one of them changed.
- **Tabs.** Four at most. A hidden tab sleeps when memory is short and loads again when used.
- **On screen.** The agent's cursor stays on the page while it has control, with the step in a few
  words. The top bar is the page: the address in the form field look, Reload, the tabs in a sheet and
  the menu, with a line that follows the real load. The bottom bar is control: the agent, its step,
  Take over and Stop, or back, forward and Give back while the person has control. The person can
  type an address or a search, or add a tab, which takes control (`Phone.visit`, `Phone.newTab`).
  While they edit the address, the open tabs and the sites always allowed are listed under it.
  Collapsed, it is a bar over every page of the app. The phone stays awake while connected. Leaving the app closes the connection, and
  coming back reconnects to the same pages. Cookies stay until Clear browsing data.
- The entry shows only in a phone build that holds the module, on Android 8 or later, with a box at
  `0.1.0-beta.449` or later (`PHONE_BROWSER_SINCE`). The web has none of it (`*.web.ts` files).
- Left out on purpose: running JavaScript (it could read session data and go around the phone's
  checks), console and network logs, file upload by the agent, recordings.

## Video jobs

Claude, Codex and agy use `generate_video` through the same chat MCP session. Only the request fingerprint is shown as the tool input in the chat record. The asker's approval card shows the prompt, options, price and frame paths. With a `video` picker it matches `video.request` to the original fingerprint so the same card survives a change. A pick asks the box for a new price without answering. When the model does not support the requested duration, resolution or audio, the card shows the closest settings it supports with their price, and only those can run. The agent repeats its original call, and the box reports the model it actually queued, and says that the person chose it on the card when it is not the one the agent asked for, with any settings that changed. Once approved, the tool queues the job and returns without waiting for generation. The daemon reads frames as the agent, streams the MP4 to `~/videos/video-<id>.mp4` as the agent and sends a signed follow-up to the original chat. It uses `ChatFiles.share` up to 64 MB. Larger files stay on disk with a note in chat. Failures use the same follow-up, without provider text. A submit refused on its first attempt created no job, so the follow-up says that nothing was charged. After an earlier attempt without a receipt, or once the recovery window has closed, the outcome is unknown, so it warns of a possible charge and says to check the activity on OpenRouter first.

## Messages between chats (2026-12-28)

Step 3 of `docs/METRO-WORKERS.md`. An agent's chat can list, read and write to its other chats of
the same project, on every model.

- **Three tools on the daemon's `/mcp`**, `session_list`, `session_read` and `session_send`
  (`mcp/session-tools.ts`), listed and callable only in a chat session that names its turn stream,
  never in a private chat, the main session or for an access key. The box
  applies no rule to them: the rules below are api.metro.box's.
- **The call works for one person**, whom the daemon finds as for a connector call (`callAskers`).
  With nobody or several people, it is refused.
- **api.metro.box decides on every call** (`chats/between.ts`, `/api/agents/chats/sessions/list`,
  `read` and `send`, signed): the chat is this agent's, the person wrote in it and is a member of
  the organization (never a guest), it has a project, and the other chat has the same agent, the
  same project and is open to that person, with the right to write for a send. Any other chat is one
  and the same 404.
- **A sent message is a user row of the other chat**, with that person as its `author`, `from_chat`
  and `hops` (`0077_chat_message_from`), and a sealed `via`, the link of the sending chat. It runs
  on the model the other chat used last. The sending chat gets a `wrote` line. Both links follow the
  title rules of `#` links, so a reader who cannot open the other chat reads "a chat you cannot
  open".
- **The daemon starts the turn itself** (`chat/between.ts`): a closed chat is started, a busy one
  queues the message, a restart keeps it. The session reads it as a `Metro:` turn with a
  `<session-message>` tag and no person (`sessionMessageText`), so it is never taken for a person or
  an admin, and it approves nothing. Its rights are those of the person the sending turn worked for.
- **No endless talk**: a chain stops after 6 messages with no person writing, and a chat sends 20
  an hour.
- **On the page** the message shows with the agent's face and "From #Title". It has no Try again:
  the ticket route answers 409 for it, since no browser may send it.
- An agent on an older version has no such tools, and nothing else changes for it.

## Workers on Gemini and ChatGPT (2026-12-28)

First part of step 4 of `docs/METRO-WORKERS.md`. A chat on any model starts workers on a Gemini
model (in `agy`) or a ChatGPT model (in Codex). The model picks the runtime, never the chat. In a
Claude chat, workers on Claude models stay Claude Code's own (its Agent tool).

- **Three tools on the daemon's `/mcp`** (`mcp/worker-tools.ts`), for a chat session that names its
  turn stream, never in a private chat, a worker, the main session or for an access key:
  `worker_options {query?, offset?}`, `worker_start {description, prompt, model}` and
  `worker_stop {worker}`. The box applies no rule to them. The agent
  needs a runner sandbox.
- **`worker_start` answers at once** with the worker's id. It works for one person, found as for a
  connector call; with nobody or several people it is refused.
- **Each worker is a process of its own in the runner** (`chat/worker-pool.ts`,
  `chat/worker-run.ts`), so it lives on when the chat's turn or session ends. It gets the metro
  tools and the connectors with the rights of the person whose turn started it, and none of the
  chat's own tools.
- **The report comes back as a `Metro:` turn of the chat**, with a `<worker-report>` tag that says
  it is no person's message and approves nothing. A closed chat is started again for it.
- **Limits**: 8 at once per chat, 24 per agent, 8 hours each.
- **A restart does not lose one.** `<agents dir>/chat-workers.json` (0600, never in the agent view
  or an export) keeps each worker until its report was read. A worker that was cut goes on
  in its own session, 3 times at most, then the chat is told it failed. A report is offered 10
  times at most.
- **Its account may be one the agent's route does not use** ("lend", `docs/rules/MODELS.md`), so an
  agent on a Claude route can use the organization's Gemini sign-in.
- **On the page** the worker shows like any other: the Workers list, its steps, Stop. The step that
  started it holds the worker's id, and api.metro.box fills in the state and the report from
  `chat_workers` each time it answers messages. A running one carries `since`, so a page with no
  live view (a load, a shared link, an agent out of reach) shows it working, for a day at most, never stopped. The page dates an ended worker by the message that
  started it.
