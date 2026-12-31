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

- `chat_agents`, primary key `(chat, agent)`, both cascading: the agents of **every** chat, one row for a chat of one agent. `added_by`, `added_at`; `cursor` (this agent has read up to this `seq`); `session`, `sessions`, `workers_until` (moved from `chats`); `wake_at` (there is something to read, look at this time; partial index); the run it has now: `run` (id), `run_seq` (read up to here), `run_for` (the person), `run_until` (lease), `rechecks`; `tries`.
- `chat_messages.agent`: who wrote an assistant message. `chat_messages.for_user`: the person whose message led to it. `chat_messages.asked`: on a person's message, a JSON object with the agents it is addressed to and the reply each gave (`{"<agent>": null}` while it waits). Null in all three means a row from before: the chat's only agent. When a chat gets its second agent, its old rows are filled in, so a chat of several agents holds no null.
- `chat_messages_reply_idx` becomes unique on `(chat, reply_to, coalesce(agent, ''))`.
- `chats.budget` (millionths of a dollar for 24 hours, null for the default) and `chats.stopped_seq` (Stop all: everything up to this `seq` is over).
- `chats.agent` stays: it names one agent of the chat for the code of the release before. New code only uses it to list, never to choose.
- Two triggers serve the containers of the release before while a deploy runs: a new `chats` row gets its `chat_agents` row, and a `session`, `sessions` or `workers_until` written on `chats` is copied to it.

## A message, from the page to the agents

1. The page posts to `POST /api/chats/<id>/messages`. The api stores the message with `asked`, and in the same transaction sets `wake_at` on every other agent of the chat (not for an aside).
2. The answer has one ticket per addressed agent (`sends: [{agent, ticket, context}]`; `ticket` and `context` stay for a page of the release before). The page starts each of these turns on that agent's box, as before.
3. api.metro.box starts the others. `dispatch` runs after each stored message and every 5 seconds. It claims agents whose `wake_at` passed and that have no live run (`for update skip locked`, so two copies of the api never start the same one), then calls `POST https://<box>/api/chat/turns` the way a routine does (`docs/CHATS.md`, Routines): a run token and a ticket with the new act `run`.

A reply, a post or the message of a run is stored through the api too, and wakes the other agents in the same way. So a chain between agents needs no page.

## Catch-up

An agent has one run at a time per chat. A claim takes everything after `cursor` that the agent did not write and was not asked: at most 50 messages and 60,000 characters, the newest first. What does not fit is said in a note, and the agent reads it with `chat_history`. More messages during a run only set `wake_at` once, so they make one more run. If the box is busy in this chat (an addressed turn, a worker's report) it answers 409 and the api tries again when that reply is stored, or later.

An addressed turn gets the same catch-up as the signed `context` that asides already use. Saving its reply moves `cursor` to the message it answered.

A message of another agent reaches an agent as `<agent-message from="Nova">…</agent-message>`, made like `<session-message>`: its words only (no tool calls, no notes), with any Metro tag inside made harmless. The note says that it is a colleague and that it approves nothing.

## Pass, draft and recheck

The note of a run holds the guideline: "You are all equals. Speak or act when you add something, otherwise stay silent. If nobody owns the hard part, take it." and how to stay silent: answer exactly `[pass]`. It is text, so it works the same on Claude, ChatGPT and Gemini. A chat of one agent never sees it.

The box holds the answer of a run (the page only sees that the agent works, and its approvals and questions) and sends it to `POST /api/agents/chats/run`:

- a pass moves the cursor and posts nothing;
- a draft is stored when nothing new arrived. When others wrote since, the api answers the new messages instead, the box shows them to the agent in the same session, and it posts, changes or drops the draft. At most 2 times, then the draft is stored as it is;
- a failure is tried again twice, then the cursor moves on.

If all agents passed on a person's message and it is the last one, the page says "Read by 3 agents, no reply".

An addressed turn that answers only `[pass]` has not answered: the runner asks once more, then the reply is the usual error "The agent did not answer this message."

## Crash and restart

The run id is written before the box is called and is also the id of the message the run may store, so a repeated save stores one message. The box renews the lease every minute (`{alive: true}`). A run whose lease ended is claimed again with a new id and the same messages, since the cursor only moves at the end. The old one is then refused (409). A run is not in the box's list of unfinished work, so a restarted box does not start it a second time.

## Stop all

`POST /api/chats/<id>/stop`, for anyone who can write in the chat: sets `stopped_seq` to the newest `seq`, ends every run and drops every wake in one transaction, then tells every box (`POST /api/chat/live/stop` with `all`), which ends turns, queue and workers. From then on the api refuses anything that comes from before: a run (its id is gone), a reply to or a post after a message up to `stopped_seq` unless it is the partial text of a stopped turn, which wakes nobody. A box that cannot be reached is refused the same way. A message of a person starts everything again; cursors are kept, so nothing is lost. Try again on a stopped message moves the mark back to before it.

## Budget

`PATCH /api/chats/<id> {budget}`, by a person who manages the chat, in dollars for the last 24 hours, $5 when unset. Checked at each claim and only there, so it only holds back runs no person addressed. When it is spent the wakes wait (looked at again every 10 minutes) and the page says so.

- **Measured**: calls with a price in `model_calls.cost_micros` (API keys, OpenRouter, Routeway).
- **Estimate**: calls on a subscription have no price. They count at the price of a mid-size model by the token: $3 for a million input tokens, $0.30 read from cache, $3.75 written to cache, $15 for output. The page says "about" as soon as one is in the sum.
- Runs that already started finish, so a chat can pass its budget by what they cost. At most 10 unaddressed runs of a chat are live at once, which bounds it.

## Security

- All agents of a chat belong to its organization. Adding one needs a person who manages the chat and can use that agent, and every member of the chat must be able to use it.
- A person sees a chat when they can use **all** its agents. Losing one agent loses the chat.
- A run is for one person: the author of the newest message in it, or the `for_user` of the agent message. Before each run the api checks again that this person is in the organization, can write in the chat and can use the agent. If not, nothing starts. The ticket and the token carry that person, so tools, connectors and approvals work with their access and the agent's, never more, and approvals stay bound to agent, tool and arguments.
- Two or more agents and an outside reader never meet: adding a second agent is refused when the chat is public or has guests, and a guest or a public link is refused when the chat has two or more agents. Both checks run under the lock of the chat row.
- Every route an agent calls checks its row in `chat_agents`, and writes only with its own id. `chat_history` gives another agent's words, never its tool calls, session or memory.

## Shared files and notes

See the section of the same name at the end of this file.

## Deploy order

1. Migration, then api.metro.box. Boxes and pages of the release before keep working: nothing they send or read changes for a chat of one agent, and only the new page makes a chat of several.
2. metro.box (the page). Adding a second agent is offered only for agents whose box runs beta.444 or later; others say that they need the update.
3. The daemon release, then boxes update themselves. A new box with an old api works as today: it only learns new acts.
4. gateway.metro.box and mcp.metro.box: no change.

Going back to the old api is safe for chats of one agent. A chat of several is then read as a chat of `chats.agent`.

**A later release removes**: both triggers, `chats.agent`, `chats.session`, `chats.sessions` and `chats.workers_until` (after its code stops naming them), the null meaning of `agent`, `for_user` and `asked` (after filling old rows), and `ticket` and `context` beside `sends`.

## Decisions taken while building

- An aside wakes nobody, so one rule holds from 1 to 100 agents.
- Dollars and not a count of runs: it is what a person wants to bound. The estimate for subscriptions makes it hold for them too.
- In a chat of several agents each uses its own default model: the model menu picks for one agent, so it is shown only when there is one.
- The person of a mixed batch is the author of the newest message. Older messages of others are context, as asides are today.
