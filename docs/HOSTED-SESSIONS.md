# Hosted sessions and personal chats (research and plan, 2026-12-11)

Status: **research done, decisions open, nothing built.** Five research passes on 2026-12-11
(Infomaniak, sandboxing, the Metro code, chat networks, how other products work); sources at the
end. This updates `docs/HOSTED-AGENTS.md` (2026-11-23, staged by another session, not on main) and
`docs/SESSIONS-IN-DB.md` (#564).

**Hosting superseded on 2026-12-14 by `docs/INFOMANIAK.md`**: one Infomaniak server for Metro's
services and every agent (each agent's whole server in a gVisor sandbox), and the database stays on
PlanetScale, moved to Frankfurt. The one server and one database per organization below are no
longer the plan. Since 2026-12-18 every agent runs on that server, and Metro has no Tailscale and
no AWS servers (`docs/INFOMANIAK.md`, step 8).

## What Less asked (2026-12-11)

- Agents stop running on customer servers. **Each server becomes an MCP server with the bash and
  file tools** (a "computer"), and **the agents run on Metro's servers**.
- On metro.box, **people stop picking an agent** when they send a message. Each person has the
  connectors, skills, memory and so on they are allowed, and uses them in the chat.
- **Discord, Telegram, WhatsApp and the other channels run outside the agent servers.**
- **Infomaniak, one server per organization, and microVMs.**
- Sessions live in Metro's database (#564).
- **Each organization's database lives on its own server, and nothing stays global.**

## What the research found

### Infomaniak cannot run microVMs today

- **No KVM in Infomaniak VMs.** Firecracker and Cloud Hypervisor (the microVMs E2B, Fly and
  Vercel use) need `/dev/kvm`. Infomaniak says nested virtualization is "not possible" on its VPS
  because of live migration; Public Cloud also live-migrates and its docs never mention it; one
  user found no `/dev/kvm` there. Not proven for Public Cloud: a 10-minute test and a written
  answer from support settle it.
- **No bare metal to rent.** Infomaniak sells no dedicated servers, only colocation (from CHF 495
  a month, our own hardware).
- **No managed Postgres.** MySQL only; Postgres is "available soon" with no date.
- **Prices change on 2027-01-01**: VMs above 8 GB cost 3 times more (a 32 GB VM goes from CHF 33
  to CHF 98 a month), VMs of 8 GB or less 1.3 times more.
- **Geneva only** (two data centres), ISO 27001, hourly billing, new VMs reachable in about 2.5
  minutes, quotas raised by support ticket.

### What can isolate sessions instead

- **gVisor** (Google; used by Modal and by claude.ai's code execution) runs each sandbox on its own
  kernel written in user space and needs no KVM, so it works inside an Infomaniak VM. About 12 MB
  per sandbox, checkpoint and restore supported. Its weak point is heavy file work (git, npm), which
  in this plan runs on computers, not in the session.
- **Firecracker** is the usual choice on bare metal (E2B, Fly, Vercel), with snapshots, but needs a
  host with KVM: Hetzner (about EUR 99 a month for 64 GB, Germany or Finland), OVHcloud or
  Scaleway, not Infomaniak.
- What others do: **one sandbox per session**, no network except a proxy on the host, and only a
  short-lived token inside (Claude Code on the web keeps the real GitHub token outside the VM).
  Allowing a third-party domain that accepts anyone's key (npm, github.com, api.anthropic.com)
  lets a prompt injection send data out with the attacker's own key: allow Metro's own endpoints
  only.
- Fit: a 32 GB host runs about 14 sessions of 2 GB at once (about 20 with memory overcommit);
  an idle session costs only disk, it stops and comes back from its transcript.

### How other products avoid an agent picker

- **One person, one assistant**: Claude, ChatGPT, Microsoft Copilot, Slack and Notion all run a
  person's chat with that person's own access. Tools are switched on in the chat, never by picking
  an agent.
- **Each person signs in to their own accounts**: a granted Gmail is that person's inbox. Metro
  keeps one sealed account per connector today, so a granted Gmail would be the same inbox for
  everyone. **This is the biggest change the new model needs.**
- **Shared chats** never load personal memory, and either use only what every member may see or
  show the asker a private preview before sharing a result.
- **Named agents stay, but optional**: ChatGPT workspace agents, Copilot agents, Glean and Notion
  keep shared agents for channels, schedules and triggers, which cannot stop to ask a person to
  sign in. Such an agent has its own identity, its own grants and a human owner. When a person
  uses one, it narrows their access, never widens it.

### Chat networks

- **Webhook networks** (Telegram bots, Threema, plain webhooks, the official WhatsApp Cloud API)
  need no process: one shared receiver can serve every organization.
- **Connection networks** (Discord, XMTP, WhatsApp through Baileys, Telegram user accounts) need
  one long-lived connection per account and **exactly one copy at a time**: two copies log a
  WhatsApp or Telegram user out, double Discord replies, and break XMTP's encryption state.
- Today's train code can run unchanged, one account per process; only the host around it is new.
- **Risks**: WhatsApp (Baileys) and Telegram user accounts risk bans, worse on shared datacenter
  addresses; Meta's terms since 2026-01-15 forbid general AI assistants on the official WhatsApp
  API (a business's support agent is allowed); Threema retries a failed callback for only 15
  minutes.

## Proposed design

**One Metro per organization, nothing global** (Less, 2026-12-11: "the Metro db in the end should
be separated per org, and living in the org server on Infomaniak"; "Nothing stay in a global
database, we should move away from that").

```
metro.box: the page (static)       auth.metro.box: sign-in relay (stateless, keeps nothing)
DNS: <org>.metro.box points at each organization's server (the only directory)
        │
org server: one Infomaniak VM per organization, a whole Metro for that organization
  ├─ Postgres: everything of the organization (people, sign-ins, roles, agents, connectors,
  │            chats, memory, sessions, calls), streamed to Infomaniak S3 as a backup
  ├─ api, mcp, gateway: today's services, serving this organization only
  ├─ host manager: one gVisor sandbox per session (a person's chat, a service agent),
  │                holds the credentials, proxies the network
  └─ channel workers and the organization's webhook receiver (outside the sandboxes)
        │
computers: customer servers running `metro computer` (bash and file tools over MCP,
           connecting out, no Claude Code, no channel, no Metro secret)
```

1. **Personal chats.** A chat belongs to a person, not an agent. Each message runs with the
   sender's grants: connectors, skills, memory collections, computers, models. The composer has
   no agent picker. A private chat uses everything the person may use; their own memory loads
   there.
2. **Each person connects their own accounts.** A connector gets "How people connect": each
   person signs in (mail, calendar, Drive, the default for personal data) or one shared account
   (today's behaviour, labelled "everyone allowed acts as <account>").
3. **Shared chats** (several members; Less, 2026-12-11): each message runs with its sender's
   grants. A result from something not every member may see (a connector, collection or computer
   someone in the chat is not allowed, or a personal sign-in) is shown to the sender privately
   first, with Share or Discard; only a shared result enters the chat's session. Personal memory
   never loads in a shared chat. Each approval is answered by the person whose message asked for it
   (today's rule).
4. **Service agents.** An agent stays, optional, as the identity of what has no person typing:
   channel accounts, schedules, connector events, its own long-lived session, its own memory
   collection, a human owner. Never a pick in the composer (later, maybe `@` to bring one into a
   chat, narrowing access). Today's agents become service agents.
5. **Computers.** `metro serve` becomes `metro computer`: an MCP server with Claude Code's own
   tools, connecting out to Metro (no Tailscale), shown as a connector of kind `computer`, granted
   to people and agents like any connector, usable from anyone's own Claude Code.
6. **The org server.** One Infomaniak VM runs the whole Metro of one organization: its Postgres,
   api, mcp and gateway (the same code as today, serving one organization; the `owner` columns
   stay, with one value per server, so one code base runs everywhere), the host manager and the
   channels. Each session runs in its own gVisor sandbox: no network but the host's proxy, which
   allows the organization's own endpoints only; only a short-lived token bound to the session
   inside; the real credentials stay outside. Idle sessions stop and resume from their transcript.
7. **Sessions in the organization's Postgres** (#564): the host manager saves every change as it
   happens and fetches a session before resuming it, all on the same server.
8. **Channels on the org server.** Webhook networks (Telegram bots, Threema, plain webhooks) post
   to `<org>.metro.box`; each connection-network account gets one worker outside the sandboxes,
   under a lease so only one copy ever runs. Incoming messages become events pushed to the
   session; replies go through the organization's mcp with today's tool names. A bot account
   answers as its service agent; a personal account (WhatsApp, Telegram user) acts as its owner,
   with a strict allowlist. Threema drops a callback after about 15 minutes of retries, so a
   server down longer loses Threema messages.
9. **What has no database.** The page (static on metro.box); DNS (Cloudflare) as the list of
   organizations and their servers; a sign-in relay: Google and Microsoft accept only registered
   return addresses, so `auth.metro.box` receives the code and forwards it, inside today's sealed
   state, to the organization server it names, keeping nothing; the provisioning tool, which
   creates the VM, the DNS record and the backup bucket through Infomaniak's and Cloudflare's APIs
   (the list of servers is Infomaniak's own).
10. **Sign-in per organization.** A person signs in at their organization's address. Someone in
    two organizations signs in to each, as with Slack workspaces; the page remembers the
    organizations signed in on that browser, and the phone app asks for the organization's address
    or opens an invite link.
11. **Backups.** Postgres streams its changes (WAL) continuously to Infomaniak S3 in the other
    Geneva data centre (pgBackRest or WAL-G, encrypted), plus a daily full backup. A lost server
    is rebuilt on a new VM in about 10 to 20 minutes, losing at most about a minute of writes. A
    restore is tested regularly.
12. **Keys.** Each organization's data is sealed with its own key, kept on its server. A copy must
    live outside the server, or a lost server's backups cannot be opened: a copy sealed to an
    operator key kept offline (to decide).
13. **Updates and operations.** One server image; a release rolls out server by server, each
    running its own migrations before its services restart. The operator view asks each server's
    admin API. Features that crossed organizations become export and import (moving an agent,
    copying skills or connectors); deleting an organization deletes its server, its backups and its
    DNS record.

## Cost (estimate, 2026-12-11)

Infomaniak prices from 2027-01-01 (official table), CHF a month: 8 GB VM (4 vCPU) 15.28, 16 GB
49.06, 32 GB 98.11; disk about 0.088 per GB (third-party sample bill), public IPv4 3.34, traffic
free; object storage about EUR 11.70 per TB a month. Each org server also runs Postgres, api, mcp,
gateway, the host manager and the channels: about 2.5 to 3 GB before any session. A session uses
about 0.2 to 1 GB (spikes to 2 to 4 GB, so a cap of 2 GB each); an idle session costs only its
transcript.

| Organization | Server | Sessions at once (2 GB cap) | CHF a month (VM, 100 GB disk, IPv4, backups) |
| --- | --- | --- | --- |
| Small (a few people, a bot or two) | 8 GB | about 2, 4 to 5 at typical use | about 28 |
| Busy | 16 GB | about 6 | about 62 |
| Large | 32 GB | about 14 | about 111 |

- Above 8 GB the 2027 price per GB is about 60% higher. A busy organization may still be cheaper
  on 16 GB than splitting its Metro across servers; one server per organization stays the rule.
- Today each agent has its own server: `t4g.medium` (2 vCPU, 4 GB) by default, about USD 29 a month
  in us-east-1 with its disk and IPv4, more in Zurich. An organization with three agents pays about
  USD 87 today and about CHF 28 on one 8 GB server.
- Shared costs almost disappear: the static page, DNS and the sign-in relay (a tiny VM or a
  Cloudflare Worker). Fly and PlanetScale go once the last organization has moved.
- Model use is unchanged and stays by far the largest cost.
- Infomaniak quotas: 10 instances at the first level, 50 at the second, 200 at the third (support
  and an identity check to go higher), so about 200 organizations need more than one project.

## Decisions

1. **Where the org servers run: one Infomaniak VM per organization, each session in a gVisor
   sandbox** (Less, 2026-12-11). Swiss, no KVM needed; Anthropic runs claude.ai's code execution in
   gVisor, and its Agent SDK deployment guide rates gVisor like Firecracker VMs ("Excellent, with
   correct setup"). Still test `/dev/kvm` and ask support: with KVM, Firecracker could replace
   gVisor without changing the rest.
2. **One database per organization, on its own server; nothing global** (Less, 2026-12-11).
   PlanetScale (in AWS us-east-1 today) stays until the last organization has moved, then goes.
   The move to PlanetScale Frankfurt is dropped (Less, 2026-12-11).
3. **api, mcp and gateway run on each org server** (Less, 2026-12-11).
4. **Backups stream continuously to Infomaniak S3 in Geneva** (Less, 2026-12-11).
5. **Shared chats: the sender's grants with a private preview** (Less, 2026-12-11), see design
   point 3.
6. **Service agents stay** for channels, schedules and events, never picked in chat (Less,
   2026-12-11).
7. **Open, with a recommendation:**
   - People connect their own accounts, with a shared account still possible per connector (yes).
   - Personal channel accounts (WhatsApp through Baileys, Telegram user): keep them, labelled at
     risk (yes).
   - Personal memory: one collection per person, loaded in their private chats, never in shared
     ones (yes).
   - The copy of each organization's key: sealed to an operator key kept offline (yes).
   - Who creates an organization: the operator only at first, self-serve later (yes).

## Steps (each ships alone; boxes keep working until their organization moves)

**Sessions go first** (Less, 2026-12-12): every session moves into Metro's database, with nothing
left on the boxes, before any of the steps below (`docs/SESSIONS-IN-DB.md`, #564). It runs on
today's database; its tables move with each organization's data in steps 4 and 13.

1. **Infomaniak check**: start a VM, test `/dev/kvm`, ask support in writing; run Claude Code under
   gVisor with Metro's runner, and Postgres with continuous backup to Infomaniak S3 and a restore
   (a spike, nothing merged).
2. **One organization per server, in the code**: api, mcp and gateway serve one organization
   against a local Postgres; sign-in at the organization's address through the stateless relay;
   per-organization keys. Today's shared deployment keeps working unchanged.
3. **The provisioning tool and backups**: create and delete an org server (VM, DNS, backup bucket,
   key copy), roll out releases server by server, the restore drill.
4. **Metro's own organization moves first**: its rows copied from PlanetScale into its own server,
   the page and its boxes pointed at `<org>.metro.box`. A box release lets a box follow its
   organization (its api, mcp and gateway addresses come from the organization, not fixed hosts).
5. **Migration alone, in every organization's database**: a session may belong to a chat with no
   agent (the sessions tables already exist, #564), `chats.agent` nullable, personal connector
   sign-ins, connector kind `computer`, service agent kind, personal memory collections.
6. **People connect their own accounts** (api, mcp, page). Useful at once from people's own Claude
   Code.
7. **Session identity** on mcp and gateway: a chat's access is the sender's grants with no agent
   layer; approvals with the person; the organization's default model route for chats.
8. **Computers**: `metro computer`, the connection hub, the `computer` connector kind.
9. **The host manager and gVisor sandboxes** on the org server: sandbox image, runner over a local
   socket, network proxy, sessions in the local Postgres, the escape tests from
   `docs/HOSTED-AGENTS.md`.
10. **Personal chats on metro.box** behind an organization switch: no agent picker, live replies
    from the org server, chat files. Old agent chats stay readable.
11. **Channels on the org server**: webhook networks first, then one worker per Discord and XMTP
    account, then personal accounts; a box release hands each account over ("account moved, do not
    start the train").
12. **Service agents on the host**: their main session, schedules, the memory routine, connector
    events; a box release moves a live session (compact, stop, upload).
13. **The other organizations move one by one**, as in step 4.
14. **Boxes become computers** (box release): `metro serve` gives way to `metro computer`,
    Tailscale goes. Fly and PlanetScale go after the last organization.
15. Voice calls (decided later), then delete the brain code from the daemon and update `CLAUDE.md`.

## Sources

Infomaniak: https://www.infomaniak.com/en/support/faq/2811/use-nested-virtualization-cloud-vps-lite-vps,
https://news.infomaniak.com/en/public-cloud-pricing-changes-2026/, https://faq.infomaniak.com/2944,
https://www.infomaniak.com/en/hosting/public-cloud/database,
https://www.infomaniak.com/en/hosting/our-cloud-computing-offers,
https://www.infomaniak.com/en/hosting/datacenter-housing, https://docs.infomaniak.cloud/quotas/,
https://www.infomaniak.com/en/support/faq/1327/public-cloud-migrate-an-instance-to-another-physical-machine,
https://c9group.dev/en/articles/infomaniak-european-cloud-review (third party),
https://hackmd.io/xUQAFKQ1QtaBtll52yI7RA (user report).

Sandboxing: https://gvisor.dev/docs/user_guide/platforms/,
https://gvisor.dev/blog/2026/11/12/checkpoint-restore/, https://modal.com/blog/modal-gvisor-maintainer,
https://code.claude.com/docs/en/agent-sdk/secure-deployment, https://www.anthropic.com/research/how-we-contain-claude,
https://github.com/firecracker-microvm/firecracker/issues/751, https://github.com/e2b-dev/runtime,
https://plori.ai/blog/firecracker-sandboxes-nested-virtualization,
https://www.hetzner.com/dedicated-rootserver/matrix-ax/.

Products: https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities,
https://claude.com/docs/claude-tag/concepts/personal-connectors,
https://help.openai.com/en/articles/20001143-chatgpt-workspace-agents-for-enterprise-and-business,
https://learn.microsoft.com/en-us/entra/agent-id/key-concepts,
https://support.microsoft.com/en-us/teams/chat-channels/how-to-use-microsoft-365-copilot-in-teams-group-chats,
https://docs.glean.com/agents/concepts/publish-slack, https://www.notion.com/help/custom-agents.

Chat networks: https://docs.discord.com/developers/events/gateway, https://core.telegram.org/bots/api,
https://faq.whatsapp.com/1217634902127718/, https://github.com/WhiskeySockets/Baileys,
https://techcrunch.com/2025/10/18/whatssapp-changes-its-terms-to-bar-general-purpose-chatbots-from-its-platform,
https://gateway.threema.ch/en/developer/api, https://xmtp.org/reference/limits/.
