# Workers and messages between chats, native to Metro (plan, 2026-12-28)

Status: steps 1 and 2 are live since 2026-12-28 (0.1.0-beta.428). Step 3 is in 0.1.0-beta.429
(`docs/CHATS.md`, Messages between chats). The first part of step 4 is built (`docs/CHATS.md`,
Workers on Gemini and ChatGPT): any chat starts Gemini and ChatGPT workers. Still a plan: Claude
workers started from ChatGPT and Gemini chats, writing to a worker, workers of workers, workers in
private chats, waiting for memory, and step 5.

Less, 2026-12-28: "we need to implement the same features than what Claude Code has for agent /
worker / communication etc but it should be native to Metro and available for any other AI model
natively. Also I think agent session should only be able to talk to the same agent with project, not ALL projects." And: "there should be a way to mention a session from another session,
exactly like on stage.box where I can type "#" and some autocomplete dropdown come with the list of
channel (sessions). And its clickable etc."

## Today

| | Claude chats | ChatGPT chats (Codex) | Gemini chats (`agy`) |
| --- | --- | --- | --- |
| Start workers | yes, in the background, on any allowed model | Codex's own subagents, and the chat waits for them in the same turn | no |
| Talk while workers run | yes | no | no |
| Workers in the chat's sidebar | yes | no | no |
| Message another chat | yes, through Claude Code | no | no |

What is wrong with it:

- **Claude Code owns the feature, not Metro.** A worker lives inside its chat's Claude Code
  process. When that process dies, its workers die too, and no other model can use them.
- **Messages between chats ignore projects.** Claude Code's `ListAgents` shows every Claude session
  open on the agent's server, the main session included. On 2026-12-28 one of Emma's chats wrote to
  two other sessions this way.
- **Those messages are hard to follow.** A session is called `agent-66`, not by its chat's title,
  only an open session can get a message, and metro.box does not show who wrote to whom.

## The idea

**The daemon runs workers and carries messages. A model only calls Metro's tools.** The tools are
the same for every model, on the daemon's `/mcp`, where Codex and `agy` chats already get
`share_file` and `chat_tags`.

| Tool | What it does |
| --- | --- |
| `worker_options` | Finds the models a worker can run on (built in step 4). |
| `worker_start` | Starts a worker with a name, a task and, if wanted, a model. Answers at once with its id. |
| `worker_stop` | Stops one of this chat's workers. |
| `session_list` | Lists this chat's workers, and the other chats it may write to, by title. |
| `session_read` | Reads the last visible messages of a chat it may write to. |
| `session_send` | Writes to a worker of this chat, or to another chat of the same project. A finished worker starts again with what it knew. |

There is no tool to wait or to ask for a result: Metro tells the chat when a worker ends or a
message comes, as it does today when a background command ends.

## Workers

- **A worker is a session of its own, in the runtime of its model**: Claude Code, Codex or `agy`.
  **The model picks the runtime, never the chat that starts the worker** (Less, 2026-12-28, after
  Emma could not use Neon from a Claude chat): a Gemini chat can start a Claude worker, and a
  Claude chat a ChatGPT one in Codex or a Gemini one in `agy`, on the organization's own
  subscription. The daemon starts it
  the way it starts a chat (`ChatTurns`), with a `worker` mark and no chat page of its own.
- **The chat stays free.** Its turn can end while workers run. The report comes back as a turn of
  Metro's own, and if the chat's session is closed by then, Metro opens it again
  (`chat/go-on.ts`, built on 2026-12-27).
- **A worker outlives its chat's process.** After a restart of Metro, each worker goes on by
  itself, with the same limits as a chat: 3 tries in an hour, 10 in all.
- **Models**: any model the person who asked may use in that chat (`worker_models` already answers
  this list). With no model named, the chat's own.
- **Rights**: a worker acts for the person whose message started it, all its life, its own workers
  included. The daemon keeps that itself, not the runtime, so a long chat cannot lose it as it did
  on 2026-12-27.
- **Approvals** of a worker show in the chat that started it, as today.
- **The page** keeps its Workers list, live steps, Stop and worker page. The box sends the same
  `workers` data for every runtime.
- **Limits**: 8 workers at once in a chat, 24 on an agent, 8 hours each, and a worker may start
  workers of its own but these may not.
- A private chat may have workers. They are kept nowhere and end with it.

**The cost: memory.** A Claude worker today shares its chat's process. A worker with its own
process takes about as much as a chat session, 260 to 360 MB. Emma has 24 GB, most other agents 4.
So the daemon starts a worker only when there is memory for it, and else keeps it waiting, shown as
Waiting in the sidebar.

## Messages between chats

**Who may read or write to whom.** All of these must hold, and api.metro.box checks them on every read
and every message, because it keeps the projects:

1. Both chats belong to the same agent.
2. Both chats have the same project. A chat without a project can write to no other chat.
3. The person the turn works for may open the other chat, and may write there for a message.
4. Neither chat is private.

The agent's main session (channels) has no project, so no chat can write to it, nor it to a chat.
An agent cannot change a chat's project (already refused today), so it cannot let itself in.

**What happens.**

- The message is saved in the other chat and shown there as "From <chat title>", with a link. The
  sending chat shows a line with a link too. Both are sealed like any chat message.
- **A closed chat can get a message**: Metro starts its session, in the runtime of its model.
- The other agent session reads it as a message from the same agent in another chat, never as a
  person. It cannot approve anything.
- That turn acts for the person of the sending turn, so connectors work and no right is gained.
- **No endless talk**: a chain of messages stops after 6 without a person writing, and a chat
  sends 20 an hour at most.

**What this does not separate.** All chats of an agent share one computer: a chat can still read
files another project left there. The project rule is about messages. Files apart per project would
be another plan.

## Naming a chat with `#`

**For people**, as on Stage:

- Typing `#` at the start of the field or after a space opens a list above the composer, 6 chats at
  most, by title, the newest first. Up, Down, Enter, Tab, Escape and a click work as in the `@`
  menu, and a new chat's composer has it too.
- The list holds the chats this agent may use from here: same agent, same project, that the person
  can open. A chat without a project has no list.
- In the message the chat is its title in blue, `#Title`. A click opens it, on the phone too.

**What is stored** is Stage's form, `[#Title](https://metro.box/#/<org>/chat/<id>)`, not the typed
title as `@` does: a title changes and two chats can have the same one, and the id does not. The
page always shows the title the chat has now.

**Nobody learns a title they may not see.** api.metro.box answers the title only to a reader who
can open that chat. Anyone else, a guest or the reader of a public link included, reads "a chat you
cannot open", with no link. It removes the stored title from what it sends them.

**For the agent**:

- It gets the title and the id with the message, so it knows exactly which chat is meant. Naming a
  chat sends nothing there by itself: the agent reads it with `session_read` or writes to it with
  `session_send` when the request needs it. "Ask #Landing page if the colours are final" is enough.
- It writes `#` links the same way in its replies: `session_list` answers the link ready to use. So
  "I asked #Landing page" is clickable. api.metro.box checks an agent's link like a person's.
- A pasted link to a chat of another project stays a plain link for people. The agent cannot read
  or write there.

## Where it is kept

- `chat_workers` (new): the chat, the parent worker, the name, the model, the state, who it acts
  for, and the sealed task and report. It lets a worker go on after a restart, and be read after
  its session is gone.
- `chat_messages`: a message from another chat is a row with the chat it came from.
- A Claude worker's transcript goes on in Metro's sessions. Codex and `agy` do not save theirs
  there yet (`docs/RUNNER-SANDBOXES.md`), so a worker on them shows its steps live and its report
  after.

## Steps

Each step ships alone.

1. **Close the gap now**: Claude chats lose `ListAgents`, and `SendMessage` reaches only the chat's
   own workers. Until step 3, no chat can write to another one.
2. **`#` on the page**: the list, the links, who sees which title. It needs only api.metro.box and
   the app, no update of the agents.
3. **Read and write between chats of one project**, for every model: `session_list`,
   `session_read`, `session_send`.
4. **Metro's workers, from every chat**: `worker_start`, `worker_stop`, `chat_workers`, the
   sidebar. First, a Claude chat starts a Gemini worker in `agy` (Google refuses Claude Code's
   requests, so its Agent tool can never run one) and a ChatGPT one in Codex. Then ChatGPT and
   Gemini chats start workers on any model, and Codex's own subagents go off. First on Tony, then
   Emma. In a Claude chat, workers on Claude models stay Claude Code's until step 5.
5. **Claude workers of Claude chats move to Metro too**, in place of Claude Code's Agent tool. Only once the
   same tasks on both sides show no more failures, no slower start than a chat, and memory that
   fits a 4 GB agent. Claude's workers work best today, so they move last.

To prove before step 4 is called done: a worker on each of the 3 runtimes, started from each of the
3; a restart in the middle; Stop; an approval; two people in one chat; 8 workers on a 4 GB agent.

## Decisions (Less, 2026-12-28)

1. **A chat without a project** writes to no other chat, and has no `#` list.
2. **A closed chat**: a message starts it again.
3. **Step 1 ships at once.** It stops messages across projects, and chats of one project cannot
   write to each other either until step 3.
4. **Claude workers of Claude chats move to Metro last.** Their Gemini and ChatGPT workers come
   first, in step 4 (Less, 2026-12-28).
5. **The `#` list** shows only the chats the agent may use from here: same agent, same project, and
   open to the person who writes.
