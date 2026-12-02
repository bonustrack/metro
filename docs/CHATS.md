# Chats on metro.box

Status: built on 2026-11-27 (Less: "start a chat with an agent from the Metro UI, like claude.ai").
Owner's decisions, asked before the build:

- **Each chat is its own Claude Code session** on the agent's server (same home, memory, skills and
  connectors as the agent), resumed when someone writes again. It does not see the agent's chat
  networks, and they do not see it. Text streams and tool calls show as they happen.
- **"Accessible for anyone" means anyone in the organization.** Nothing is ever public.
- **Any member can start a chat** with any agent that has a server. The person who started a chat,
  or an organization admin, renames, shares and deletes it.

## The shape

```
page ──(1) POST /api/chats/<id>/messages ──> api.metro.box   stores the message sealed,
     <─────────── send ticket ──────────────                 answers a short signed ticket
page ──(2) POST /api/chat/turns {ticket, text} ──> the box   checks the ticket offline,
                                                             runs `metro chat` as the agent
page ──(3) POST /api/chat/turns/<msg>/events (long poll) ──> the box: parts as they come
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
  chat: a pin is personal), `chat_messages` (`seq`, `role` `user` or `assistant`, `author` for a
  user message, `reply_to` for a reply, sealed `body`, `at`; one reply per message; `answered_by`,
  migration `0041_chat_answered_by`, the reply that answers a user message, see Messages sent while
  the agent answers).
- A person's message body is `{text, files?}`: `files` describes up to 5 files of at most 20 MB
  (`ChatFile` in `@metro-labs/core/chat`: an id metro.box gives, a cleaned name, a MIME type, a
  size). The bytes are never on metro.box: they live on the agent's server (owner's call,
  2026-11-27), see Files. A message may be files only; the chat's title is then the first file's
  name.
- **Every title and message body is sealed** with `METRO_CONNECTORS_KEY` (AES-256-GCM, purpose
  `metro-chat/v1`, additional data owner and `<chat>/<message>` or `<chat>/title`), so a value
  copied to another chat or organization does not open. Without the key every chat route answers
  503. Ids, times, roles and who wrote are kept in clear.
- A chat is deleted with its agent (cascade) and when its agent moves to another organization
  (`dropAgentChats` in the move's transaction, `chats_agent_idx`). Nothing is deleted by time.
- `chat_reads` (`0036_chat_reads`: chat, user, `seen_seq`, cascading with the chat) keeps how far each
  person has read each chat: reading a chat page moves it to its newest message (never back), but
  not a read the page makes while it is not in front (`?seen=0`: a hidden tab, or the phone app in
  the background, where react-query's focus follows `AppState`, `lib/app-focus.ts`). The migration
  marked every existing chat read for its starter, the people added and, for a chat shared with the
  organization, every member. Each listed chat carries `activity` (its newest message and its newest
  person's message, found per chat through the `(chat, seq)` index): `working` while that person's
  message has no reply answering it (`answered_by`, or a reply whose `reply_to` names it) and is under
  130 minutes old, counted from Try again too (it moves `updated_at`), so a message the box never got
  does not look busy forever (the box's 2-hour cap plus its 10 minutes of save retries); else `unread`
  when the newest message is a reply past what this person has read, else null. Reading a chat page also updates
  that chat's `activity` in the cached list at once. The list shows `working` as a gray dot that pulses in opacity only, and
  `unread` as a still white dot (not for the chat open on screen); it re-reads every 10 s while a
  chat is working, else every 30 s, and once more when an open chat's reply is saved.
- The list answers 200 chats at most, the person's pinned ones first, so a pin never falls off; a
  chat page answers its last 500 messages, newest first within 4 MiB of sealed bodies (the newest
  message always), so one read stays bounded. A person starts at most 5,000 chats per organization
  (409 after). A new message is taken while the agent answers (see Messages sent while the agent
  answers); it is refused with 409 only when 21 messages from people already follow the newest reply
  (`WAITING_MAX`: one answered and `CHAT_QUEUE_MAX`, 20, waiting on the box; checked inside the
  insert's transaction, so two posts racing for the last place cannot both land). Until 2026-12-02 a
  new message was refused while the newest one had no reply. A title that cannot be opened reads
  `This title could not be read.`, never an empty title.

## Who sees what

- A chat is visible to its starter, the people they added (members of the organization only, 50 at
  most) and, when `shared` is `organization`, every member. Everyone who sees a chat can write in
  it and pin it. Only the starter or an admin of the organization changes it (title, sharing,
  people) or deletes it, and an admin only sees the private chats of others it was added to.
  A person who left the organization never blocks a change of people or sharing: the next change
  drops them from the chat, while adding anyone outside the organization is still a 400.
- Every read checks the token's organization; a chat of another organization, or one not shared
  with you, is a 404, never a 403 (no existence oracle).

## Chat tickets (`@metro-labs/http/chat-ticket`)

- RS256 with Metro's sign-in key (`METRO_AUTH_SIGNING_KEY`), so a box verifies them with the key set
  it already keeps for sign-in. Header `typ: metro-chat`, `aud: metro-chat`: a chat ticket never
  passes as a sign-in token (those need `typ: JWT` and a `sid`), and a sign-in token never passes
  as a ticket.
- Claims: organization, agent row id, chat, user, the sender's name and email (`email`, absent when
  unknown; a box drops a value that is not an address), `admin` (only when the sender is an admin of
  the organization), `act`, a `jti`. A send ticket made by Try
  again carries the author's name and email, not those of who pressed it.
  - **send** (2 minutes): also the message id, the SHA-256 of its text and, when the message has
    files, `files` (each file's id, name, type and size, so the box takes exactly those bytes); a
    send ticket with files lives 15 minutes, so the uploads have time. A ticket string is at most
    8,192 characters. The box refuses another
    text, another person (the bearer's `sub` must match), another agent (its enrolled server id),
    another organization (`.owner`), and a ticket already used (`jti` kept until it expires).
  - **view** (2 minutes): reading a live reply, stopping it, answering its approvals. The page gets
    a fresh one with every read of the chat.
- Refusals are 403, never 401, so a stale ticket never signs the page out.

## The turn on the box (`apps/daemon/src/chat/`)

- `POST /api/chat/turns {ticket, text}` starts `metro chat` as the agent (`claude/chat-process.ts`:
  `metroCli(['chat'])` through `asAgent`, in a memory scope of a quarter of the session's), sends
  `{t: 'turn', prompt, from, resume, files?, missing?}` on its stdin, and reads JSON lines from its
  stdout. The text may be empty only when the ticket has files. **Files never hold a turn back**: it
  starts with the files that arrived and names the others as missing (see Files), since a message that
  never starts is never answered and a reload loses the bytes. One reply per chat at a time (a message
  sent meanwhile waits, see below), at most 3 at once per box (429), 2 hours at most. In a shared chat
  the prompt starts with `<name>: `. **A box that expects an agent user and has none refuses (503)**,
  so a chat never runs as `metro`. The ticket's `jti` is spent only once the turn started or the
  message waits, so a 409 or 429 leaves the same ticket usable.
- **Ending a turn ends its processes.** `metro chat` reports `{t: 'pid', pid, group}` (its own pid,
  then the runner's process group). Stop writes `{t: 'stop'}`; a turn still there 15 s after a stop,
  after `done` or at the 2-hour cap gets SIGTERM, then SIGKILL every 15 s until it exits, sent with `kill` run as the
  agent (`signalChatTurn`; the daemon, as `metro`, cannot signal the agent's processes itself, and a
  signal to `sudo` is no reliable way to reach them). `metro chat` forwards SIGTERM to the
  runner's group and kills the group 10 s later. **A chat stays busy until its process really
  exits**: a failed signal is logged and never ends the turn, so the next message cannot resume the
  same session beside a process that still runs.
- **A reply is settled only when the process has exited and its output has ended**, so lines written
  just before the exit are kept. When something still holds the pipe 15 s after the exit, the runner's
  group gets SIGKILL first, then the reply settles. The runner itself exits only once its stdout is
  empty (`exitFlushed`).
- The chat's MCP side session is never closed to make room or for idleness while one of its requests
  runs (a `tool_call` can take 120 s), so a client re-initializing in a loop cannot cut it.
- **Output is read in lines of at most 1 MiB, split on `\n` only** (`chat/lines.ts`): a longer line
  is dropped and logged by its size, never buffered whole, and U+2028 inside a line stays text. A
  part the daemon cannot read still holds its index as an empty text part (`turnEventOf`), so the
  parts after it are not lost.
- The SDK session id of each chat is kept in `<agents dir>/chat-sessions.json` (2,000 chats), so the
  next message resumes it. A session whose transcript is gone from the box (deleted, or a new box)
  is not resumed: the chat goes on in a fresh session instead of failing on every message.
- **A chat's transcript never shows on the agent's Sessions page**: the box's `/api/claude/sessions`
  routes leave out, and answer 404 for, every session a chat ever used (`hidden` in
  `ClaudeApiDeps`, checked on the path's parts as the router reads them, so `//`, a trailing `/`,
  `raw=1`, `tool=`, PUT and DELETE are all covered, and case-insensitive). The file keeps that list
  (`hidden`) apart from the 2,000 chats it can resume and never drops from it. **An unreadable file
  hides every transcript** and is never written over until it is fixed or removed.
- **An approval a chat causes waits on metro.box only**: the chat's MCP client sends `x-metro-chat: 1`
  and always gets a side session, never the agent's slot, whatever the runner is doing. A channel Ask
  it makes and a connector approval its `tool_call` causes are listed on `GET /api/approvals` but
  posted in no chat network and never told to the agent's own session (see
  `docs/rules/TOOL-POLICIES.md`).
- Live state lives in memory only (`chat/turn.ts`): the parts, the last 4,000 events, the result,
  and whether api.metro.box took the reply (`delivery`: `pending`, `saved`, `failed`). **Saving is
  retried for 10 minutes** with a pause from 3 s doubling to 60 s; a refusal that cannot change (a 4xx
  other than 401, 408, 425 and 429) is not retried. A reply stays while it is being saved and 10
  minutes after. **The same message sent again while its reply is kept is saved again, never run
  again.** A box restart forgets running replies; the page then offers Try again, which asks
  api.metro.box for a new send ticket for the same message.
- `POST /api/chat/turns/<message>/events {ticket, after}` waits up to 25 s for something new and
  answers the events after `after`, or a snapshot of the parts when `after` is older than what is
  kept, or at once with a snapshot when `after` is past the newest event (the page's first read uses
  that, see Messages sent while the agent answers). `/stop` and `/answer {approval, allow}` write to the process.
- The reply that is saved is fitted to 400,000 UTF-8 bytes (tool output shrinks first), under the
  seal limit and the agent route's body limit. The daemon never logs a reply or the process's
  stderr, only its own `metro chat:` lines.

## Messages sent while the agent answers (2026-12-02)

Less chose to queue them: a message sent while the agent answers is saved and shown at once, the
agent finishes its current answer, then answers everything sent meanwhile together, in one reply.

- **api.metro.box** takes a person's message after a person's message (see Storage for the limit of
  21). A reply names every message it answers: `POST /api/agents/chats/reply {chat, message, reply,
  answers?}`, `answers` a list of at most 40 ids (twice `CHAT_QUEUE_MAX` of `@metro-labs/core/chat`:
  a stopped turn of 20 messages plus the 20 its stop dropped), each a person's message of that chat (404 otherwise, 400 for anything that is not a list of ids), `message`
  always among them and the reply's `reply_to`. Without `answers` (an older box) the reply answers
  `message` only. Saving the reply sets `answered_by` to the reply's id on each of them, in the same
  transaction, never over another reply's mark. A message is answered when `answered_by` is set or a
  reply's `reply_to` names it (replies saved before the column): Try again on it is 409, and a chat
  page answers `answeredBy` on every person's message (null when unanswered, the reply's id else,
  filled from `reply_to` for older replies). A reply is appended at the end, so the reply to the
  message that ran lands after the messages that waited behind it.
- **The box** (`chat/queue.ts`, `ChatTurns` in `chat/turns.ts`): a chat is busy from the start of
  its turn until metro.box took or finally refused that reply (`delivery` no longer `pending`), so
  the next turn resumes the same session and its reply is saved after the previous one. A message
  sent to a busy chat, or to a chat that already has messages waiting, waits in memory: 20 per chat
  at most (409 `The agent already has 20 messages waiting in this chat.` after, and the ticket stays
  usable), in the order they reached the box, and the same message sent again while it waits or runs
  only answers its turn again. `POST /api/chat/turns` then answers `{turn: <message>, queued: true}`
  (`queued` is absent for a turn that started). Once the reply in progress is saved or failed, **one
  turn answers every message that waited in that chat**: its id is the last of them, it runs with the
  last one's effort, and its reply is saved as the reply to that last message with `answers` naming
  all of them. When the box already answers 3 chats, the waiting messages take the next free place.
  A batch whose process cannot start is logged and dropped, its messages left unanswered. **When
  metro.box refuses the reply in progress because the chat is gone or closed to this agent** (403 or
  404 from the reply route, which answers 404 for a deleted chat or message, a chat of another agent
  or organization, and a message that is not a person's message of that chat), the messages waiting
  in that chat are dropped with one warning (`chatGone` in `connectors/chat-reply.ts`); any other
  failure, passing (network, timeout, 5xx, 401, 408, 425, 429) or not, still runs them.
- **What the page reads**: every view of `…/turns/<message>/events` carries `answers` (the messages
  that turn answers, in order) and `queued` (the messages waiting in that chat, in order), beside the
  fields it had. The events of a waiting message wait up to 25 s for its turn to start, then answer
  that turn's view (the turn of every message it answers is the same), or, while it still waits,
  `{seq: 0, delivery: 'pending', events: [], parts: null, done: false, state: null, error: null,
  answers: [], queued: [...]}`; a waiting message that was dropped is 404. `/answer` on a waiting
  message answers `{answered: false}`.
- **Stop** on the running message, or on any waiting one, stops the answer in progress and drops
  every message waiting in that chat, and **the stopped reply answers them too** (Less, 2026-12-02:
  after a Stop nothing may look busy): they join that turn's `answers`, so each gets `answered_by`,
  the chat's `working` dot clears, their events show the stopped turn, and Try again on them is 409
  (the person writes again instead). When no answer runs any more (its reply is still being saved,
  or the chat waits for a free place), the dropped messages get a stopped reply of their own, with no
  parts, saved as the reply to the last of them. A stop on an earlier, finished message of the chat
  stops nothing. The 2-hour cap stops the answer only; what waits then runs.
- **A daemon restart forgets what waits**, like the replies in progress: those messages stay
  unanswered, and Try again starts them. An upload for a waiting message is 409, as for one that
  started.
- `metro chat` takes such a turn as `{t: 'turn', messages: [{prompt, from, files?, missing?}, …],
  resume, effort?}` (a turn of one message keeps the line of before) and gives the agent one user
  message: each message built as a single one is (`chatMessageText`), in order, separated by a blank
  line, then the image blocks of all their files, five at most per turn so the request stays within
  the API's size (the others are only listed, with their path). `CHAT_RULES` tell the agent that
  messages sent while it answered arrive together, each in its own tag, and that it answers them in
  one reply. Its stdin lines may be 5 MiB (20 messages).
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
  - **Hand-over** (`useHandOver`, `handQueued`): every later message this page sent is handed to the
    box at once, one at a time per chat and in order (`inOrder`; a hand-over still running after 2
    minutes no longer holds the next one), its files first, since the box refuses an upload (409) for a
    message it already holds and starts a waiting message with the files that arrived. The answer
    `{turn, queued: true}` counts as accepted. A hand-over that fails is left for the watch, which hands
    it over itself when that message comes up, and nothing after it is handed meanwhile.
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
  name is a 404, and so is a malformed id. The body must be exactly the signed size (a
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
  20 MB and a link whose target is outside the agent's home, takes a type from the extension, keeps
  the next part index for the file and writes `{t: 'share', n, path, name, type}`, then answers
  `Shared <name>.`. The daemon puts an empty text part at `n` at once, copies the file as the agent
  (`copyIntoHome`: the same link check, a regular file, 20 MiB at most) under a new id with its
  sidecar, then sets `{type: 'file', file}` at `n`, so the page sees it live and it is saved with the
  reply. A share it cannot copy keeps its empty part. Lines are applied in order, and the reply waits
  for a copy in progress (60 s at most) before it ends and is saved.
- **Serve**: `GET /api/chat/files/<chat id>/<file id>`, bearer plus a view or send ticket of that
  chat in `x-metro-chat-ticket` (a ticket of another chat, an unknown file, a file or folder that is a
  link are all 404). `Content-Type` is the sidecar's type only for png, jpeg, gif and webp
  (`Content-Disposition: inline`), else `application/octet-stream` with
  `attachment; filename*=UTF-8''<name>`; always `X-Content-Type-Options: nosniff`,
  `Cache-Control: private, max-age=300` and `Content-Length`. The preflight of both routes allows
  `PUT` and `GET` and the `authorization`, `content-type` and `x-metro-chat-ticket` headers.
- **Cleanup**: on the attachment reaper's schedule (at start, then every 10 minutes), `find -P` as the
  agent removes everything under `chat-files` older than `METRO_ATTACH_TTL_DAYS` (7 days), then empty
  folders unchanged for 10 minutes; it never follows a link. Then the folder is held to the
  attachment cache's budget (`METRO_ATTACH_MAX_MB`, 2048 by default): the oldest files go first, each
  with its sidecar, removed as the agent (`capFolder` in `chat/files-cap.ts`, links neither counted
  nor followed). Files also go when the server is
  replaced: the page then says the file is no longer on the agent's server.

## `metro chat` and the chat session (`packages/sdk-runner/src/chat-*.ts`)

- `metro chat` prepares the runner store like `metro agent`, takes `headlessEnv` (the gateway, the
  agent key, tool search, the hour of cache) and runs `chat-main.ts` with Bun in its own process
  group. Its stdin and stdout are the protocol above; logs go to stderr.
- The session: `claude_code` preset plus the Harness system prompt and `CHAT_RULES`, the agent's
  settings, skills and memory, the `metro` MCP server over HTTP (a side session of the daemon:
  tools only), the Gateway page's model and only that one (`applyFlagSettings`, as the runner), the
  agent's permission mode, `AskUserQuestion` and the plan tools off. Every message reaches the agent
  as `<chat-message from="<name>" email="<address>" verified="true">` (`chatMessageText` in
  `sdk-runner/src/channel-text.ts`): the box passes the ticket's sender in the turn line (`from`),
  the attributes are escaped like a channel's meta, and a `<chat-message` or `</chat-message` in the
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
  guard hook and the session-start rules stand aside: a chat works on its own thread and shows its
  tool calls. It may start subagents (the Agent tool) for long, parallel or deep work, as `CHAT_RULES`
  say. **In a chat they always run in the foreground** (2026-12-01): a `PreToolUse` hook
  (`inForeground` in `chat-turn.ts`) sets `run_in_background: false` on a call named exactly `Agent`
  or `Task` (never `TaskCreate` and the like, whatever the matcher catches), nested workers included,
  and `CHAT_RULES` say so. The chat process ends with its reply, so a background worker was
  cut off mid-step (seen on the local stack: the reply said it was waiting, and both workers stopped
  with a tool call unanswered). Several started in one message still run in parallel.
- **Effort** (2026-11-27): `POST /api/chat/turns` takes an optional `effort` (`low`, `medium`,
  `high`, `max`; anything else is dropped), the turn line carries it, and the chat process adds
  `x-metro-effort: <level>` to `ANTHROPIC_CUSTOM_HEADERS` (`withEffortHeader`), so gateway.metro.box
  runs that turn's main thread at it (subagents keep the route's helpers level, see
  docs/rules/MODELS.md). No effort means the route's main-thread level.
- Parts (`@metro-labs/core/chat`): `text`, `tool` (name, input and result as text, 4,000 characters
  each; ids and names made safe with `chatName`), `approval` (waiting, allowed, denied), `file` (one
  the agent shared, see Files). Thinking and
  a worker's inner messages are never in the reply: a subagent's row (its `Agent` tool part) carries
  only `steps` (how many tools it called) and `now` (its latest tool and first argument, 200
  characters), updated live, and `worker`, the worker's id (`WORKER_ID_RE`), set from the SDK's
  `task_started` message for that `tool_use_id` (2026-12-01). Its `result` is the report the worker
  handed back (its `SubagentHandback` call's `message`), not the note Claude Code gives the model
  ("This agent's report was delivered to you as a message…", with its id and usage); the model still
  gets that note. The worker's own conversation stays in its file on the box and is read on demand,
  see Workers below. When the permission mode asks, the approval waits in the
  chat itself (30 minutes, then denied) and anyone who can read the chat answers it there; it is not
  listed on the agent's Home, so a private chat stays private.
- Its main thread still thinks at the gateway's main-thread effort (`low` by default): the gateway
  cannot tell a chat from the agent's front yet.

## The page (`apps/app/src/components/discussions/`)

- A **Chats** section in the rail (first, above Agents) and a tab on the phone. The list pane shows
  Pinned then Recent (14 px capitals), each chat one line like Stage's and claude.ai's: the title, the
  working or unread dot, and the time (`listTime`: the hour today, the weekday this week, else the
  date), 42 px rows, no picture; the organization's own address `#/<org>` is a new chat (the list on a phone),
  so switching organizations lands there (`#/<org>/chat`, the address before 2026-11-27, still
  opens it), `#/<org>/chat/new/<agent>` starts one with an agent picked, `#/<org>/chat/<id>` is one
  chat. The agents list is `#/<org>/agents`. `chat` and `agents` are reserved slugs.
- The chats home (`#/<org>`, wide screen) is the new chat: a greeting by first name and time of day,
  then a row of the agents' pictures (32 px; the chosen one ringed, the others dimmed, each named in
  the shell's tooltip, `topTip`; the last one used is remembered; a + for a new agent, admins only), then one composer
  centred on the screen (720 px, two rows to start, "Ask <agent>"), then under it Add people (the
  same picker as Share; they join with the first message, `members` on `POST /api/chats`), the
  effort and the model (Less, 2026-12-01, from Stage's composer). While the page loads a chat or the agents, the main pane shows one spinner in
  the middle of the screen, never skeleton rows.
- The page re-reads an open chat from api.metro.box every 10 s, only while its tab is visible, so what
  others (or the same person in another window) write shows up. The long poll to the box is cut
  after 40 s and retried, and an expired view ticket is renewed. A message the page adds to its copy
  of the chat (or a chat it adds to the list) first cancels the read in flight, so an older answer
  never wipes it.
- The page gates the composer on the box: no server, offline, stopped, updating, or older than
  `CHAT_SINCE` (`0.1.0-beta.341`). The field is locked, with its usual placeholder, until the box's
  status is known (`chatGate` in `lib/chat-queries.ts`). On a box older than `0.1.0-beta.349`, Send stays off while a reply runs, and until the box says the finished reply is saved on
  metro.box (`replyHolds` in `lib/chat-turn.ts`), so a follow-up never lands before the reply it
  follows; a newer box takes it while the agent answers (see Messages sent while the agent answers). While the page does not know yet whether a reply runs, the reply shows a placeholder line,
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
  When a read brings the new message in before its post answered, the watch hands it to the box as
  soon as the send ticket arrives.
- A chat page is left-aligned with Stage's 18 px gutter from the middle pane's edge, header included
  (2026-12-01; from 2026-11-27 it was a centred column of 760 px), 12 px between messages, Stage's
  messenger numbers measured on stage.box. Replies render with the app's `MarkdownBlock`, like transcripts, except
  that **an image is never loaded**: it shows as a link with its alt text or address (`linkImages`),
  since a reply can carry text a connector brought in, and an image address would send data out. The
  composer is docked at the bottom of a chat page, flat and across the whole middle pane (the shell's
  `dock` mode: the page fills the screen, and a phone hides the tab bar there), styled like Stage's:
  large text, + for files and the picture button for photos at the bottom left (Stage's `ComposerBtn`:
  38 px round, 24 px icons that turn white under the pointer, Stage's tooltips Attach and Image, the
  + pulled 12 px towards the picture button), and at the bottom right a round send button only when there is something to send
  (spinning while a send is under way), the stop button while a reply runs (on a box with the queue, only while nothing is typed), else nothing. The home's composer has the same inside, in a rounded box. Every
  message, the person's and the agent's, is a row like Stage's: picture (24 px, Stage's messenger
  `sm`), name, time, then the text. A person's picture is the one they uploaded, else the one their
  sign-in gave (`peopleOf`: `coalesce(avatar, picture)`, as the members list; before 2026-12-01 a chat
  sent only the sign-in picture, so an uploaded one never showed). A picture that fails to load shows
  the person's or agent's generated pattern (`AgentAvatar`), never a gray circle.
- A failed reply says so in plain words; the raw error shows only with technical details on.
- Each message shows only its time (24-hour, `3xs`, Stage's `bubbleTimestamp`), and a thin line names the day where the day changes and before the first message (Today, Yesterday, else the weekday and date, the year only when it is not this year), like Discord (2026-12-02; before, an older message read "Dec 1, 23:43"). Under an agent reply: Copy (its text,
  never its tool calls) and how long the reply ran (`ms`, measured on the box from start to end and
  saved with the reply; older replies show none). The chat page has a compact sticky top bar across
  the middle pane (the agent's picture and the title, then the sidebar button and the menu), and the
  thread starts with the agent's picture (64 px) and the title.
- **The sidebar** (`ChatSidebar.tsx`, Less, 2026-12-01, like Stage's member list): on a wide screen,
  on the right of a chat, open by default and closed with the top bar's button (remembered in this
  browser, `metro.chat.side`); on a phone the button shows it in place of the thread, until the page
  changes (opening a worker from it shows the worker). Sections, each
  with an icon, a small capital label and a count: Members (the agent, the person who started the
  chat with a crown, the people it is shared with, and a line when the whole organization can open
  it), Workers, Model (as in the composer) and Effort (the picker, which moved here from the chat's
  composer).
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
  Failed or Stopped, and its steps. Each opens its own page, `#/<org>/chat/<id>/worker/<tool id>`,
  read only (Less chose that over messaging a worker, which the Agent SDK cannot do directly): the
  task the agent gave, then the worker's own steps, like a reply, refreshed every 3 s while it works.
  The steps come from the box: `POST /api/chat/workers/<worker id> {ticket}` (any ticket of the
  chat) reads `agent-<worker id>.jsonl` under the chat's current session folder only
  (`<claude dir>/projects/*/<session>/subagents/`, as the agent, the last 2 MB; `readWorkerParts` in
  `claude/worker-files.ts`, `workerParts` in `@metro-labs/core/chat-worker`), so a ticket never reads
  another chat's worker; 404 when the chat has no session there or the file is gone, 400 for an id
  that is not one. The page asks only a live box on `0.1.0-beta.345` or later (`stepsAllowed`), for a
  worker with an id, with a 15 s timeout, once more when the worker ends; otherwise, or when the box
  has nothing, it shows the worker's progress and its result from the reply, and a failed read says
  so under it. The worker's report becomes its own text (`SubagentHandback` is not a step), and
  Markdown on the worker page never loads an image, as in replies. A worker row in a reply opens that
  page too; a worker's own nested workers stay plain rows.
- A connector call (`tool_call`) shows the connector's logo and name (the client's `connectorOfKey`
  over the connectors assigned to the chat's agent), and the tool. When mcp.metro.box answers
  `needs_approval`, the row shows one card per approval link in the answer whose listed approval is
  this row's own call (the same connector tool, and the same arguments when the box lists them; an id
  steered into a result for another call shows nothing), while the box still lists it as waiting: the same read as the agent's Home (`['approvals', base]`, `useApprovalLists`), shown
  only from a read that worked, is fresh and comes from a live box. The card takes its connector,
  tool and arguments from that listed approval and lists every argument under Everything in this
  call, like Home. Approve and continue answers it on the box (`POST /api/approvals/<id>`), refreshes
  that read and sends "I approved it (<id>). Go on." so the agent repeats the call with the approval
  id (the chat rules tell it to): at once when no reply holds the chat, else once that reply is saved
  (`holdGoOn` in `lib/chat-sends.ts`, posted from the watch's end). A failed answer keeps the buttons with
  the error under them; an approval that worked but whose message could not be sent says it was
  approved. A permission prompt inside a reply lists every argument too, and keeps its answer until
  the reply reports it. It still shows on the
  agent's Home like every connector approval.
- **Files on the page** (`components/discussions/ChatFiles.tsx`, `ComposerFiles.tsx`,
  `lib/chat-files.ts`, `lib/chat-uploads.ts`, the client's `api/chat-files.ts`). The composer has an
  attach button (a paperclip, first in the home's bottom bar, before the field in a chat) only for a
  live box on `0.1.0-beta.343` or later (`filesAllowed`; an unknown version never hides it, and it
  shows nothing until the box's status is known). The web opens a file input that takes several
  files and also takes images pasted into the field (`lib/chat-pick.web.ts`); a phone offers Photos
  (`expo-image-picker`) and Files (`expo-document-picker`). Chosen files are removable chips (name,
  size, a thumbnail for an image); more than 5, or one over 20 MB, is refused with one sentence
  (`addPicked`). Send works with files and no text. A send posts the files' name, type and size,
  keeps their bytes in memory under the ids metro.box gave (`holdSent`, paired by order and size),
  then the watch uploads them one at a time to the box (`PUT /api/chat/files/<message>/<file>`, send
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
  An image (`INLINE_IMAGE_TYPES`) is a 240 by 180 thumbnail read from the box with the chat's view
  ticket (`GET /api/chat/files/<chat>/<file>`, renewed once on a 403), from a blob url on the web
  and a data URI on a phone, a placeholder of that size until it has loaded; a tap opens it full
  size. Any other file is a chip (name, size) that downloads on the web and opens the share sheet on
  a phone (`lib/chat-file-view.ts`). A 404 says "No longer on the agent's server.", or "Not on the
  agent's server yet." while the message has no reply.
- **Effort and model** (`components/discussions/ComposerControls.tsx`, `lib/chat-effort.ts`,
  `lib/chat-model.ts`). Under the home's composer, next to Add people, and in a chat's sidebar, an
  effort picker: Default (no effort
  sent, so the gateway's main-thread level, which its item names from the box's `GET /api/model`
  `effort.main`, "Default: Low"; just "Default" while that is read or for a box that does not answer
  it), Low, Medium, High, Max. It shows only for a live box on `0.1.0-beta.344` or later (`effortAllowed`; an
  unknown version never hides it). The choice is kept per chat in this browser
  (`metro.chat.effort:<chat id>`, Default stores nothing); the home's choice becomes the new chat's,
  and every turn the page starts in that chat sends it (`effort` on `POST /api/chat/turns`, read
  when the turn starts: first message, follow-ups, Try again, the approval's Go on). Beside it, the
  model the chat's main thread runs as, its provider's logo (24 px) and name, never a control (the
  sidebar's Model shows the same, `ModelName`): the main model of the box's
  `GET /api/model` named like the Gateway page (`modelOrder`, `nameIn` over the account's model
  list), a placeholder of its size while the box or the list is read, nothing when the box does not
  answer or has no route. Any box with `/api/model` shows it.
- **Subagent rows**: a tool part named `Agent` or `Task` is a subagent (`subagentRow` in
  `lib/chat-words.ts`). Its row is named by the input's `description` (else "Subagent"), not in the
  tool font; while it runs, a spinner and "N steps · <latest step>" (the part's `steps` and `now`,
  live). Pressing it opens the worker's page (see Workers) instead of the tool detail.

## What private does not cover

A chat runs as the agent, with the agent's tools, on the agent's box. Its transcript is a file in the
agent's home: an admin with the Terminal or Files can read it, the agent can read it when someone asks
it to in another conversation, and the daily memory routine may file facts from it into the agent's
memory, which members can read. Private means other members do not see the chat on metro.box. An
approval the chat's work asks for (a connector or channel Ask) waits on the agent's Home like any
other approval, with its tool and every argument, for every member: anyone in the organization can
answer it there, as the approvals rule says.

## Local test

A local stack (own Postgres, api, daemon and app on this Mac) needs `METRO_API_HOST` on the api
(the host it checks agent signatures against, like `METRO_MCP_HOST`) and `METRO_API_URL` on the
daemon (where it sends its signed requests), plus `METRO_AUTH_BASE` for the sign-in keys.
