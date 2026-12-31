import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { eventChatOf, eventSenderOf, type EventSender, type SenderPointers, type WebhookBody } from '@metro-labs/http/mcp-events';
import type { McpConnectorEvent, McpSettled } from '@metro-labs/http/mcp-server-protocol';
import { senderListOf, senderVerdict } from '@metro-labs/http/sender-list';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { EVENTS_WAITING_MAX, type EventAssignment, type EventRow } from '@metro-labs/connectors/db/connector-events';
import type { Receiver } from '@metro-labs/connectors/db/connector-subscriptions';
import { failureText } from '@metro-labs/connectors/db/errors';
import { connectorKeys } from '@metro-labs/core/connector-keys';
import { openSecret, sealSecret } from '@metro-labs/connectors/secrets';
import { agentConnectors, type AgentConnector } from './catalog.js';
import type { McpDeps } from './deps.js';
import { canSayIn } from './say.js';

type EventOutcome = 'delivered' | 'skipped' | 'dropped_sender' | 'dropped_unverified' | 'dropped_paused' | 'dropped_unassigned' | 'expired';

const REFUSED = { not_listed: 'dropped_sender', not_verified: 'dropped_unverified' } as const;

type EventDeps = Pick<McpDeps, 'key' | 'events' | 'calls' | 'inboxWatch' | 'now'>;

interface Owned {
  owner: string;
  agent: string;
  connector: string;
  event: string;
}

type Kept = Pick<McpConnectorEvent, 'timestamp' | 'data' | 'sender' | 'senderVerified' | 'chat'>;

type OccurredEvent = Extract<WebhookBody, { kind: 'event' }>;

function senderPointersIn(text: string | null): SenderPointers | null {
  const parsed: unknown = text === null ? null : JSON.parse(text);
  if (!isRecord(parsed) || typeof parsed.id !== 'string') return null;
  return { id: parsed.id, ...(typeof parsed.verified === 'string' ? { verified: parsed.verified } : {}), ...(typeof parsed.chat === 'string' ? { chat: parsed.chat } : {}) };
}

async function record(deps: Pick<McpDeps, 'events' | 'calls' | 'now'>, row: Owned, outcome: EventOutcome, ms: number): Promise<void> {
  const assigned = await deps.events.assignments(row);
  const name = assigned.find((connector) => connector.id === row.connector)?.name ?? null;
  deps.calls.record(row, { kind: 'event', connector: row.connector, connectorKey: connectorKeys(assigned).get(row.connector) ?? row.connector, connectorName: name, tool: row.event, outcome, ms, at: deps.now() });
}

export function recordEvent(deps: Pick<McpDeps, 'events' | 'calls' | 'now'>, row: Owned, outcome: EventOutcome, ms: number): void {
  record(deps, row, outcome, ms).catch((err: unknown) => {
    log.warn({ agent: row.agent, connector: row.connector, err: failureText(err) }, 'mcp: could not record a connector event');
  });
}

const keptOf = (event: OccurredEvent, sender: EventSender | null, chat: string | null): Kept => ({
  timestamp: event.timestamp,
  data: event.data,
  ...(sender === null || sender.id === null ? {} : { sender: sender.id }),
  ...(sender?.verified === undefined ? {} : { senderVerified: sender.verified }),
  ...(chat === null ? {} : { chat }),
});

export async function receiveEvent(deps: EventDeps, receiver: Receiver, event: OccurredEvent): Promise<'kept' | 'dropped' | 'duplicate' | 'full'> {
  const sub = receiver.subscription;
  const pointers = senderPointersIn(sub.sender);
  const sender = eventSenderOf(pointers, event.data);
  const verdict = senderVerdict(senderListOf(receiver.senders), sender);
  if (verdict === 'allow' && (await deps.events.waiting(sub)) >= EVENTS_WAITING_MAX) return 'full';
  const id = newId();
  const body = verdict === 'allow' ? sealSecret(deps.key, sub.owner, id, keptOf(event, sender, eventChatOf(pointers, event.data)), 'event') : null;
  if (!(await deps.events.keep({ id, owner: sub.owner, connector: sub.connector, agent: sub.agent, subscription: sub.id, event: sub.event, eventId: event.eventId, body, receivedAt: deps.now() }))) return 'duplicate';
  if (verdict === 'allow') {
    deps.inboxWatch.notify(sub.agent);
    log.info({ agent: sub.agent, connector: sub.connector, event: id }, 'mcp: a connector event waits for the agent');
    return 'kept';
  }
  recordEvent(deps, sub, REFUSED[verdict], 0);
  log.info({ agent: sub.agent, connector: sub.connector, verdict }, 'mcp: a connector event was dropped by who can write');
  return 'dropped';
}

function opened(deps: Pick<McpDeps, 'key'>, row: EventRow): Kept | null {
  try {
    const body = row.body === null ? null : openSecret(deps.key, row.owner, row.id, row.body, 'event');
    if (!isRecord(body) || typeof body.timestamp !== 'string' || !isRecord(body.data)) return null;
    return { timestamp: body.timestamp, data: body.data, ...(typeof body.sender === 'string' ? { sender: body.sender } : {}), ...(typeof body.senderVerified === 'boolean' ? { senderVerified: body.senderVerified } : {}), ...(typeof body.chat === 'string' ? { chat: body.chat } : {}) };
  } catch {
    log.warn({ event: row.id }, 'mcp: a waiting connector event could not be opened');
    return null;
  }
}

function refusalOf(event: string, kept: Kept, held: EventAssignment | undefined): EventOutcome | null {
  if (held?.events.includes(event) !== true) return 'dropped_unassigned';
  const verdict = senderVerdict(senderListOf(held.senders), { id: kept.sender ?? null, ...(kept.senderVerified === undefined ? {} : { verified: kept.senderVerified }) });
  return verdict === 'allow' ? null : REFUSED[verdict];
}

async function handedOver(deps: Pick<McpDeps, 'key' | 'toolLists'>, row: EventRow, connector: AgentConnector | undefined, held: EventAssignment | undefined): Promise<McpConnectorEvent | EventOutcome | null> {
  if (connector === undefined) return 'dropped_unassigned';
  const kept = opened(deps, row);
  if (kept === null) return null;
  const refused = refusalOf(row.event, kept, held);
  if (refused !== null) return refused;
  const { chat, ...rest } = kept;
  const { id, key, name } = connector;
  return { id: row.id, connector: { id, key, name }, event: row.event, eventId: row.eventId, ...rest, ...(chat !== undefined && (await canSayIn(deps, connector)) ? { chat } : {}) };
}

export async function waitingEvents(deps: EventDeps & Pick<McpDeps, 'store' | 'toolLists'>, identity: AgentKeyRow): Promise<McpConnectorEvent[]> {
  const now = deps.now();
  if (!(await deps.events.due(identity, now))) return [];
  const rows = await deps.events.claim(identity, now);
  if (rows.length === 0) return [];
  const [connectors, assignments] = await Promise.all([agentConnectors(deps, identity), deps.events.assignments(identity)]);
  const out: McpConnectorEvent[] = [];
  const dropped = new Map<string, EventOutcome | null>();
  for (const row of rows) {
    const of = ({ id }: { id: string }): boolean => id === row.connector;
    const event = await handedOver(deps, row, connectors.find(of), assignments.find(of));
    if (event === null || typeof event === 'string') dropped.set(row.id, event);
    else out.push(event);
  }
  for (const row of await deps.events.settle(identity, [...dropped.keys()])) {
    const outcome = dropped.get(row.id) ?? null;
    if (outcome !== null) recordEvent(deps, row, outcome, 0);
  }
  return out;
}

export async function settleEvents(deps: EventDeps, identity: AgentKeyRow, settled: McpSettled[]): Promise<void> {
  for (const outcome of ['delivered', 'paused'] as const) {
    const rows = await deps.events.settle(identity, settled.filter((entry) => entry.outcome === outcome).map((entry) => entry.id));
    for (const row of rows) recordEvent(deps, row, outcome === 'delivered' ? 'delivered' : 'dropped_paused', deps.now() - row.receivedAt);
  }
}
