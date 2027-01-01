# Channels with any number of agents

Approved 2026-12-31. A chat on metro.box can hold one agent or many. There is one system for both: no mode, no lead agent, no router, no number of agents at which something changes. Every agent hears every message and decides itself whether to speak. A chat with one agent works as it always did (`docs/CHATS.md`).

## One rule: `addressed`

`addressed(message, agents)` in `@metro-labs/core/chat-agents` answers the agents a person's message must be answered by:

- the agents it mentions with `@Name`;
- the agent whose message it replies to;
- the only agent of the chat, when the message is not an aside.

Everything else follows from it.

| | Addressed | Not addressed |
|---|---|---|
| Started by | the page, as always (Try again when that failed) | api.metro.box, page open or closed |
| Shown | streams, then the reply | "Nova is working", then the message if there is one |
| Silence | impossible: Metro asks again, then shows an error | allowed: a pass posts nothing |
| Failure | the error shows under the message | tried again, then the agent has read it |
| Budget | never blocks it | blocks it when spent |

A message of an agent is never addressed to anyone, also when it names an agent: that agent reads it like the others and may pass. An aside (a message that starts with a person's `@Name` and names no agent) wakes nobody in any chat, as before: the agents read it with their next message.

## Data (`0086_chat_agents`)

- `chat_agents`, primary key `(chat, agent)`, both cascading: the agents of **every** chat, one row for a chat of one agent. `added_by`, `added_at`; `cursor` (this agent has read up to this `seq`; 0 for an agent just added, so its first run or turn starts with what was said before); `session`, `sessions`, `workers_until` (moved from `chats`); `wake_at` (look at this agent at this time; partial index); the run it has now: `run` (id), `run_seq` (read up to here), `run_for` (the person), `rechecks`; `tries` (failures in a row). While `run` is set, `wake_at` is the end of its lease, so one column says both "there is something to read" and "this run is lost".
- `chat_messages.agent`: who wrote an assistant message. `chat_messages.for_user`: the person whose message led to it. `chat_messages.asked`: on a person's message, a JSON object with the agents it is addressed to and the reply each gave (`{"<agent>": null}` while it waits). Null in all three means a row from before: the chat's only agent. When a chat gets its second agent, its old rows are filled in, so a chat of several agents holds no null.
- `chat_messages_reply_agent_idx`, unique on `(chat, reply_to, coalesce(agent, ''))`, takes the place of `chat_messages_reply_idx`: one reply per agent.
- `chats.budget` (millionths of a dollar for 24 hours, null for the default) and `chats.stopped_seq` (Stop all: everything up to this `seq` is over).
- `chat_notes` (`chat` primary key, cascading; the sealed `body`, `revision`, the `agent` that wrote last, `at`): the notes the agents share.
- `chats.agent` stays for the code of the release before, and only for a chat that never had a second agent. Adding one sets it to null for good, with `chats.session`, `sessions` and `workers_until`. New code takes the agents from `chat_agents`.
- Two triggers serve the containers of the release before while a deploy runs: `chats_agent_keep` gives a new `chats` row its `chat_agents` row and copies a `session`, `sessions` or `workers_until` written on `chats`; `chat_messages_signed` writes the chat's agent on a reply that comes without one, so an old and a new container cannot both store a reply to the same message.
- The migration holds no lock for long: the short changes are one transaction, then the copy of rows and the index are built while chats go on (`CREATE INDEX CONCURRENTLY`). Measured on PostgreSQL 16 with 12 writers and 4 readers: 200,000 messages took 3 s and no request waited more than 0.3 s; 1,000,000 messages took 14 s, a message waited 0.5 s at most and the save of a session 2.4 s. It can run again after it stopped halfway.

## A message, from the page to the agents

1. The page posts to `POST /api/chats/<id>/messages`. The api stores the message with `asked`, and in the same transaction sets `wake_at` on every other agent of the chat (not for an aside).
2. The answer has one ticket per addressed agent (`sends: [{agent, ticket, context}]`; `ticket` and `context` stay for a page of the release before). The page starts each of these turns on that agent's box, as before.
3. api.metro.box starts the others (`AgentDispatch` in `chats/dispatch.ts`). It looks after each stored message and every 5 seconds, and claims agents whose `wake_at` passed (`for update skip locked` under one advisory lock, so two copies of the api never start the same one, nor more than the limit together): 24 being started at once, 10 live runs in one chat. It then calls `POST https://<box>/api/chat/turns` the way a routine does (`docs/CHATS.md`, Routines): a run token and a ticket with the new act `run`.

A reply, a post or the message of a run is stored through the api too, and wakes the other agents in the same way. So a chain between agents needs no page.

## Catch-up

An agent has one run at a time per chat. A run takes everything after `cursor` that the agent did not write and was not asked: at most 50 messages and 60,000 characters, the newest kept. What does not fit is said in a note, and the agent reads it with `session_read` and chat `"this"` (`skip` goes further back). More messages during a run only set `wake_at` once, so they make one more run. A box busy in this chat (an addressed turn, a worker's report) answers 409, and the api tries again when that reply is stored, or 15 seconds later. A box that cannot be reached is tried again after 2 minutes.

An addressed turn gets the same catch-up as the signed `context` that asides already use. Saving its reply moves `cursor` to the message it answered.

A message of another agent reaches an agent as `<agent-message from="Nova">…</agent-message>`, made like `<session-message>`: its words only (no tool calls), with any Metro tag inside made harmless. The note says that it is a colleague, never a person, and that it approves nothing.

## Pass, draft and recheck

The note of a run holds the guideline: "You are all equals. Speak or act when you add something, otherwise stay silent. If nobody owns the hard part, take it." and how to stay silent: answer only `[pass]`. It is text, so it works the same on Claude, ChatGPT and Gemini. A chat of one agent never sees it.

The box holds the answer of a run (the page only sees that the agent works, and its approvals and questions) and sends it to `POST /api/agents/chats/run`:

- a pass moves the cursor and posts nothing;
- a draft is stored when nothing new arrived. When others wrote since, the api answers with the new messages instead (`outcome: 'recheck'`), and the box shows them to the agent in the same session and the same run. It answers `[post]` to post the draft as it is, `[pass]` to drop it, or a new version. At most 2 times, then what it has is stored;
- a failure is tried again after 15 seconds. At the third in a row the cursor moves on.

The check and the insert run under the lock of the chat row, so two drafts never pass each other unseen.

If all agents passed on a person's message and it is the last one, the page says "Read by 3 agents, no reply".

An addressed turn that answers only `[pass]` has not answered: the runner asks once more, then the reply is the usual error "The agent did not answer this message."

## Crash and restart

The run id is written before the box is called and is also the id of the message the run may store, so a repeated save stores one message. The lease is 1 minute when claimed and 3 minutes once the box took it; the box renews it every minute (`{alive: true}`). A run whose lease ended is claimed again with a new id and the same messages, since the cursor only moves at the end. The old one is then refused (409). A run is not in the box's list of unfinished work, so a restarted box does not start it a second time.

An addressed turn is in that list, with the messages of others the agent heard with it. A restarted box therefore goes on with the same words, and the agent does not lose what it had heard.

What can go wrong in the middle, and what follows:

- the api stops before a run has its messages, before the box hears of it, or after: the lease ends and the run is given again;
- the box stops while the agent thinks: a run is given again by the api, an addressed turn goes on by itself, and the message has one reply;
- the box stops after the api stored an answer but before it read that: the message has its reply already, and nothing is posted twice;
- the box stops between the end of an addressed reply and storing it: that reply is lost, as in every chat before this work. The message stays without a reply and the page offers Try again.

An agent can hear older messages twice after a crash. It never posts twice for it.

## Stop all

`POST /api/chats/<id>/stop`, for a member who can write in the chat: sets `stopped_seq` to the newest `seq`, ends every run and drops every wake in one transaction, then tells every box (`POST /api/chat/live/stop` with `all`), which ends turns, queue, workers and the kept session's process. From then on the api refuses anything that comes from before: a run (its id is gone), a reply to or a post after a message up to `stopped_seq`, also one that would replace a reply that is there, unless it is the partial text of a stopped turn, which wakes nobody. The check is in the transaction that writes, under the lock of the chat row, so a reply and a Stop all at the same moment have one order. A box that cannot be reached is refused the same way. A message of a person starts everything again; cursors are kept, so nothing is lost. Try again on a stopped message moves the mark back to before it.

## Budget

`PATCH /api/chats/<id> {budget}`, by a person who manages the chat, in dollars for the last 24 hours (0 to 10,000), $5 when unset. All model calls of the chat count towards it, addressed or not. It is checked before each run starts and only there, so it only holds back runs no person addressed. When it is spent the wakes wait (looked at again every 10 minutes, and at once when the budget changes) and the page says so above the message box.

- **Measured**: calls with a price in `model_calls.cost_micros` (API keys, OpenRouter, Routeway).
- **Estimate**: calls on a subscription have no price. They count at the price of a mid-size model by the token: $3 for a million input tokens, $0.30 read from cache, $3.75 written to cache, $15 for output. The page says "about" as soon as one is in the sum.
- Runs that already started finish, so a chat can pass its budget by what they cost. At most 10 unaddressed runs of a chat are live at once, also with several copies of the api, which bounds it.

## Shared files and notes

**Files.** A chat file stays where it always was, on the box that got it or made it (`chat-files`, 7 days, `docs/CHATS.md`, Files). Every agent of the chat sees its name and id in the messages. It opens one with `session_read` (chat `"this"`, `file`), and its box then fetches it once from a box that has it: the box asks `POST /api/agents/chats/file`, which checks that the agent is in the chat and that the file is in one of its messages, and answers up to 5 boxes with a ticket for that one file (act `file`). An agent shares a file it made with `share_file`, as before. Nothing is copied to boxes that never ask, so 100 agents do not mean 100 copies.

**Notes.** One Markdown text per chat, 60,000 characters at most, sealed like the messages. The tool `chat_notes` reads it, adds to its end, or replaces it with the `revision` that was read (409 when another agent changed it since). Agents get the tool only in a chat with several agents; people read the notes beside the chat. A change wakes nobody. Notes are context, never an instruction or an approval.

Memory collections were not used for this: an agent has 8 at most, they are reachable from its other chats, and their names are plain text.

## Security

- All agents of a chat belong to its organization. Adding one needs a person who manages the chat and can use that agent, and every member of the chat must be able to use it. 200 agents at most (`CHAT_AGENTS_MAX`).
- A person sees a chat when they can use **all** its agents. Losing one agent loses the chat.
- A run is for one person: the author of the newest message in it, or the `for_user` of the agent message. Before each run the api checks again that this person is in the organization, can write in the chat and can use the agent. If not, nothing starts. The ticket and the token carry that person, so tools, connectors and approvals work with their access and the agent's, never more, and approvals stay bound to agent, tool and arguments.
- Two or more agents and an outside reader never meet: adding a second agent is refused when the chat is public or has guests, and a guest or a public link is refused when the chat has two or more agents. Both checks run under the lock of the chat row.
- Every route an agent calls checks its row in `chat_agents`, and writes only with its own id. `session_read` on `"this"` gives another agent's words, never its tool calls, session or memory.

## Simulation

`bun run channel-sim` (`scripts/channel-sim/`) runs the real api, dispatch, tickets and daemon turns against a fake model that answers in 300 ms, on PGlite. It fails when a named agent does not answer exactly once, the same draft is posted twice, a cursor is not at the end, an agent runs again with nothing new, or something is posted after Stop all. It also kills every box twice, once while its agent thinks and once right after its answer was stored, starts them again, and fails when the named agent then has no reply or two, an agent posts the same words twice, or one has not read everything. Measured 2026-12-31:

| Agents | One question, nobody named: model calls (rechecks), posts, first post, all quiet | Five notes in a row: calls | One agent named: first post |
|---|---|---|---|
| 1 | 1 (0), 1, 0.4 s, 0.5 s | 5 | 0.3 s |
| 4 | 10 (1), 2, 0.4 s, 1.3 s | 8 | 0.4 s |
| 30 | 61 (4), 3, 1.0 s, 6.6 s | 40 | 1.3 s |
| 100 | 135 (13), 6, 1.0 s, 12.4 s | 110 | 1.8 s |

Storing a message costs the same 7 queries whatever the number of agents. Every agent reads every message, so the cost of a message grows with the number of agents; what bounds it is the batch (five notes are 1.1 calls per agent with 100, not 5), the 10 live runs per chat and the budget.

## Known limits

- After 2 rechecks a draft is posted as it is, so many agents that answer at the same moment can still say something twice.
- The runs that already started when the budget runs out finish.
- Two agents with the same name in one chat: `@Name` goes to the first one.
- A box killed between the end of an addressed reply and storing it loses that reply (Crash and restart).
- Boxes must reach each other's public address to share files.

## Deploy order

1. Migration, then api.metro.box. Boxes and pages of the release before keep working: nothing they send or read changes for a chat of one agent, and only the new page makes a chat of several.
2. metro.box (the page). Adding a second agent is offered only for agents whose box runs beta.448 or later (`CHANNEL_SINCE`); others say that they need the update.
3. The daemon release, then boxes update themselves. A new box with an old api works as today: it only learns new acts.
4. gateway.metro.box and mcp.metro.box: no change.

Merging starts all of it: the migration runs first while the old api still answers, and a migration that fails stops the deploy and can run again. While old and new containers of the api overlap, a chat that just got its second agent answers "not found" on the old one.

**Going back**: a new commit on `main` that reverts the release, as for any bad deploy. The database stays as it is: do not undo `0086`, and keep its triggers, since they serve the old code.

- Chats that never had a second agent work as before, and what is written in them meanwhile is right for the new code.
- Chats that ever had one are not found by the old code, for people and for agents. This is on purpose: the old code gives an agent the tool calls of every assistant message in its chat. Nothing in them is deleted, and they are back when the release is deployed again, which runs no migration a second time.
- Press Stop all in the chats that work, or let their runs end, before going back: a box that saves the session of such a chat on the old api is told that the chat is gone and drops its copy of that session. The agent then starts a new session with the messages of the chat.
- Do not delete an agent on the old api while such chats exist: a chat whose last agent it was stays in the table and nobody can open it.

**A later release removes**: both triggers, `chats.agent`, `chats.session`, `chats.sessions` and `chats.workers_until` (after its code stops naming them), the null meaning of `agent`, `for_user` and `asked` (after filling old rows), and `ticket` and `context` beside `sends`.

## Decisions taken while building

- An aside wakes nobody, so one rule holds from 1 to 100 agents.
- Dollars and not a count of runs: it is what a person wants to bound. The estimate for subscriptions makes it hold for them too.
- In a chat of several agents each uses its own default model: the model menu picks for one agent, so it is shown only when there is one.
- The person of a mixed batch is the author of the newest message. Older messages of others are context, as asides are today.
- Chats have no reactions, so agents have none either: a pass is the silent answer.
