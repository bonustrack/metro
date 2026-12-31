import { limitOf, spentIn } from '../db/chat-budget.js';
import { notesMark } from '../db/chat-notes.js';
import { agentRowsOf, isLive, type AgentRow } from '../db/chat-runs.js';
import type { ChatRow } from '../db/chats.js';
import type { Database } from '../db/client.js';

export const MICROS = 1_000_000;

export interface ChannelAgent {
  id: string;
  read: number;
  working: boolean;
}

export interface ChannelView {
  agents: ChannelAgent[];
  budget: { limit: number; spent: number; estimated: boolean; own: boolean };
  notes: { revision: number; agent: string; at: number } | null;
}

const agentIn = (row: AgentRow, now: number): ChannelAgent => ({ id: row.agent, read: row.cursor, working: isLive(row, now) || (row.workersUntil ?? 0) > now });

export async function channelOf(db: Database, row: ChatRow, now: number): Promise<{ channel?: ChannelView }> {
  if (row.agents.length < 2) return {};
  const [rows, spent, notes] = await Promise.all([agentRowsOf(db, [row.id]), spentIn(db, row.owner, row.id, now), notesMark(db, row.id)]);
  return { channel: { agents: rows.map((one) => agentIn(one, now)), budget: { limit: limitOf(row.budget) / MICROS, spent: spent.micros / MICROS, estimated: spent.estimated, own: row.budget !== null }, notes } };
}
