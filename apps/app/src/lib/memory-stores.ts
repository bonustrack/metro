import { groupAccess, toolOverride, withGroup, withTool, type ToolPolicy } from '@metro-labs/client/api/policy';
import { STORE_DESCRIPTION_MAX, STORE_NAME_MAX, STORES_PER_AGENT, storesOf, type MemoryStore, type MemoryStoreChange, type StoreAgent } from '@metro-labs/client/api/memory-stores';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { countWords } from './call-stats.js';
import { GROUP_WORD, accessOfChoice, choiceOfAccess, type PermissionChoice, type PermissionGroup } from './permission-words.js';
import { storageWords } from './skill-words.js';

export const STORE_GROUPS: readonly PermissionGroup[] = ['read', 'write', 'delete'];

export const SHARED_EMPTY = 'Shared memory is a set of notes several agents read and write together, like a team handbook. Give it to the agents that need it.';

export const SHARED_MEMBER_NOTE = 'Only an admin of the organization creates shared memory and gives it to agents.';

const DELETE_COMMAND = 'delete';

export const isPending = (query: { data: unknown; error: unknown }): boolean => query.data === undefined && query.error === null;

export function storeChoice(policy: ToolPolicy, group: PermissionGroup): PermissionChoice {
  if (group === 'delete') return choiceOfAccess(toolOverride(policy, DELETE_COMMAND) ?? groupAccess(policy, 'write'));
  return choiceOfAccess(groupAccess(policy, group));
}

export function withStoreChoice(policy: ToolPolicy, group: PermissionGroup, choice: PermissionChoice): ToolPolicy {
  const access = accessOfChoice(choice);
  return group === 'delete' ? withTool(policy, DELETE_COMMAND, access) : withGroup(policy, group, access);
}

export const accessParts = (policy: ToolPolicy): { label: string; choice: PermissionChoice }[] => STORE_GROUPS.map((group) => ({ label: GROUP_WORD[group], choice: storeChoice(policy, group) }));

const notesWords = (count: number): string => (count === 1 ? '1 note' : `${countWords(count)} notes`);

const agentsWords = (count: number): string => (count === 1 ? '1 agent' : `${countWords(count)} agents`);

export function storeCounts(store: Pick<MemoryStore, 'notes' | 'bytes' | 'agents'>): string {
  const given = store.agents.length === 0 ? 'no agent yet' : agentsWords(store.agents.length);
  return [notesWords(store.notes), storageWords(store.bytes), given].join(' · ');
}

export function storeLines(store: MemoryStore): { subtitle: string; detail: string | undefined } {
  const description = store.description.trim();
  return description === '' ? { subtitle: storeCounts(store), detail: undefined } : { subtitle: description, detail: storeCounts(store) };
}

export const storeHeaderLine = (store: Pick<MemoryStore, 'description'>): string => store.description.trim() || 'No description yet.';

export const pathWords = (path: string): string => `Agents that have it find these notes at ${path}`;

export interface StoreForm {
  name: string;
  description: string;
  slug: string;
}

export function storeFormProblem(form: StoreForm, editing: boolean): string | null {
  const name = form.name.trim();
  if (name === '') return 'Give it a name.';
  if (name.length > STORE_NAME_MAX) return `Use ${String(STORE_NAME_MAX)} characters at most for the name.`;
  if (form.description.trim().length > STORE_DESCRIPTION_MAX) return `Use ${String(STORE_DESCRIPTION_MAX)} characters at most for the description.`;
  return editing && form.slug.trim() === '' ? 'Give it a path name.' : null;
}

export function storeChange(store: MemoryStore, form: StoreForm): MemoryStoreChange {
  const change: MemoryStoreChange = {};
  if (form.name.trim() !== store.name) change.name = form.name.trim();
  if (form.description.trim() !== store.description) change.description = form.description.trim();
  if (form.slug.trim() !== store.slug) change.slug = form.slug.trim();
  return change;
}

export function deleteStoreLines(store: MemoryStore): string[] {
  const notes = store.notes === 0 ? 'It has no note yet.' : `Its ${notesWords(store.notes)} go with it, with every version, and cannot be brought back.`;
  const agents = store.agents.length === 0 ? null : `${store.agents.length === 1 ? 'The agent that has it loses' : `The ${agentsWords(store.agents.length)} that have it lose`} it at once.`;
  return [`This deletes “${store.name}” from the organization.`, notes, agents].filter((line) => line !== null);
}

export function storeAgentName(row: StoreAgent, servers: readonly Server[] | undefined): string {
  const server = servers?.find((one) => one.id === row.agent);
  return server === undefined ? (row.name ?? 'Removed agent') : serverLabel(server);
}

export interface GiveChoice {
  server: Server;
  full: boolean;
}

export function giveChoices(store: MemoryStore, stores: readonly MemoryStore[], servers: readonly Server[]): GiveChoice[] {
  const holds = new Set(store.agents.map((row) => row.agent));
  return servers
    .filter((server) => !holds.has(server.id))
    .map((server) => ({ server, full: storesOf(stores, server.id).length >= STORES_PER_AGENT }))
    .sort((a, b) => serverLabel(a.server).localeCompare(serverLabel(b.server)));
}

export const FULL_LINE = `Has ${String(STORES_PER_AGENT)} shared memories, the most an agent can have`;

export const removeLines = (name: string, store: string): string[] => [`${name} loses “${store}” at once: it can no longer read or write its notes. You can give it again later.`];
