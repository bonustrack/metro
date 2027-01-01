import { parseId } from '@metro-labs/core/ids';
import type { ChatEvent } from '@metro-labs/core/chat';
import { ApiError } from '@metro-labs/http/api-error';
import { agentNames, CHAT_AGENTS_MAX, type AgentsChange } from '../db/chat-agents.js';
import { membersAmong } from '../db/chat-people.js';
import type { Database } from '../db/client.js';
import { NO_NAME } from './agent-history.js';
import { MICROS } from './channel-view.js';
import { boxAgent, reachable, type Caller, type ChatsDeps, type OpenChat } from './read.js';

export const ONE_AGENT_OUTSIDE = 'A chat with several agents cannot be shared outside the organization. Remove the guests and the public link first, or keep one agent.';
const AGENTS_SHAPE = `agents must be a list of 1 to ${String(CHAT_AGENTS_MAX)} different agent ids`;
const BUDGET_SHAPE = 'budget must be a number of dollars from 0 to 10000, or null for the default';
const BUDGET_MAX = 10_000;

export async function agentsWanted(deps: ChatsDeps, caller: Caller, open: OpenChat, value: unknown): Promise<string[] | undefined> {
  if (value === undefined) return undefined;
  const ids = Array.isArray(value) && value.length > 0 && value.length <= CHAT_AGENTS_MAX ? value.map(parseId).filter((id) => id !== null) : [];
  if (ids.length === 0 || !Array.isArray(value) || new Set(ids).size !== value.length) throw new ApiError(AGENTS_SHAPE, 400);
  const added = ids.filter((id) => !open.row.agents.includes(id));
  for (const agent of added) await boxAgent(deps, caller, { agent });
  if (added.length > 0) await reachable(deps, caller.owner, added, [...(await membersAmong(deps.db(), caller.owner, [open.row.createdBy, ...open.members]))]);
  return ids;
}

export function budgetOf(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > BUDGET_MAX) throw new ApiError(BUDGET_SHAPE, 400);
  return Math.round(value * MICROS);
}

export async function agentsEvent(db: Database, owner: string, { added, removed }: AgentsChange): Promise<ChatEvent[]> {
  if (added.length + removed.length === 0) return [];
  const names = await agentNames(db, owner, [...added, ...removed]);
  const named = (ids: readonly string[]): string[] => ids.map((id) => names.get(id) ?? NO_NAME);
  return [{ kind: 'agents', added: named(added), removed: named(removed) }];
}
