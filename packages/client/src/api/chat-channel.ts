import { filled, isRecord, kept, nonNegative, str, strings } from '../read.js';

export const CHANNEL_SINCE = '0.1.0-beta.448';

export interface ChannelAgent {
  id: string;
  read: number;
  working: boolean;
}

export interface ChannelBudget {
  limit: number;
  spent: number;
  estimated: boolean;
  own: boolean;
}

export interface ChannelNotes {
  revision: number;
  agent: string;
  at: number;
}

export interface Channel {
  agents: ChannelAgent[];
  budget: ChannelBudget;
  notes: ChannelNotes | null;
}

export type AskedAgents = Record<string, string | null>;

export interface AgentSend {
  agent: string;
  ticket: string;
  context: string | null;
}

export interface ChannelLinks {
  agent?: string;
  asked?: AskedAgents;
  repliesTo?: string;
}

const toChannelAgent = (value: unknown): ChannelAgent | null => (isRecord(value) && typeof value.id === 'string' ? { id: value.id, read: nonNegative(value.read), working: value.working === true } : null);

function toBudget(value: unknown): ChannelBudget {
  const budget = isRecord(value) ? value : {};
  return { limit: nonNegative(budget.limit), spent: nonNegative(budget.spent), estimated: budget.estimated === true, own: budget.own === true };
}

const toNotes = (value: unknown): ChannelNotes | null => (isRecord(value) ? { revision: nonNegative(value.revision), agent: str(value.agent), at: nonNegative(value.at) } : null);

export const toChannel = (value: unknown): Channel | null => (isRecord(value) ? { agents: kept(value.agents, toChannelAgent), budget: toBudget(value.budget), notes: toNotes(value.notes) } : null);

export function agentsOf(value: Record<string, unknown>): string[] {
  const agents = strings(value.agents);
  return agents.length > 0 ? agents : [str(value.agent)];
}

const askedOf = (value: unknown): { asked?: AskedAgents } =>
  isRecord(value) ? { asked: Object.fromEntries(Object.entries(value).map(([agent, reply]) => [agent, filled(reply)])) } : {};

export function channelLinks(value: Record<string, unknown>): ChannelLinks {
  const agent = filled(value.agent);
  const repliesTo = filled(value.repliesTo);
  return { ...(agent === null ? {} : { agent }), ...askedOf(value.asked), ...(repliesTo === null ? {} : { repliesTo }) };
}

const toSend = (value: unknown): AgentSend | null =>
  isRecord(value) && typeof value.agent === 'string' && typeof value.ticket === 'string' ? { agent: value.agent, ticket: value.ticket, context: filled(value.context) } : null;

export const sendsOf = (body: unknown): AgentSend[] => kept(isRecord(body) ? body.sends : null, toSend);
