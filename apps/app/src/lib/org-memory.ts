import type { AgentMemoryUsage, OrgMemoryActivity, ReadNote } from '@metro-labs/client/api/memory-usage';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import type { UsageDays } from '@metro-labs/client/api/skill-usage';
import { whenLabel } from '@metro-labs/client/api/when';
import { countWords, type StatTile } from './call-stats.js';
import { folderOf } from './agent-memory.js';
import { noReadsInRangeWords, ORG_NOT_READ_YET, readRangeWords, readsWords, writesWords } from './memory-usage.js';
import { daysWords } from './skill-usage.js';
import { storageWords } from './skill-words.js';

export const ORG_MEMORY_EMPTY = 'No agent has a note yet. An agent writes notes as it learns about you and your work.';

const iso = (at: number): string => new Date(at).toISOString();

const notesWords = (count: number): string => (count === 1 ? '1 note' : `${countWords(count)} notes`);

export const withNotes = (usage: Pick<OrgMemoryActivity, 'agents'>): AgentMemoryUsage[] => usage.agents.filter((agent) => agent.notes > 0);

export const orgEverRead = (usage: Pick<OrgMemoryActivity, 'agents' | 'people'>): boolean => usage.people.lastReadAt !== null || usage.agents.some((agent) => agent.lastReadAt !== null);

export const ORG_TILE_LABELS = ['Reads', 'Writes', 'Notes', 'Agents with memory'] as const;

const AGENTS_DETAIL = 'have at least one note';

export const orgTileDetails = (days: UsageDays, now = Date.now()): readonly (string | undefined)[] => [readRangeWords(days, now), daysWords(days), undefined, AGENTS_DETAIL];

export function orgTiles(usage: OrgMemoryActivity, now = Date.now()): StatTile[] {
  const [reads, writes, notes, agents] = ORG_TILE_LABELS;
  const people: StatTile[] = usage.people.lastReadAt === null ? [] : [{ label: 'Read by people', value: countWords(usage.people.reads), detail: `${readRangeWords(usage.days, now)}, from their own tools`, danger: false }];
  return [
    { label: reads, value: countWords(usage.reads), detail: readRangeWords(usage.days, now), danger: false },
    ...people,
    { label: writes, value: countWords(usage.writes), detail: daysWords(usage.days), danger: false },
    { label: notes, value: countWords(usage.notes), detail: storageWords(usage.bytes), danger: false },
    { label: agents, value: `${countWords(withNotes(usage).length)} of ${countWords(usage.agents.length)}`, detail: AGENTS_DETAIL, danger: false },
  ];
}

export const orgNoReadsWords = (usage: OrgMemoryActivity, now = Date.now()): string => (orgEverRead(usage) ? noReadsInRangeWords(usage.days, now) : ORG_NOT_READ_YET);

export function agentNameOf(agent: Pick<AgentMemoryUsage, 'id' | 'name'>, servers: readonly Server[] | undefined): string {
  const server = servers?.find((one) => one.id === agent.id);
  return server === undefined ? (agent.name ?? 'Agent') : serverLabel(server);
}

export const agentActivityWords = (agent: Pick<AgentMemoryUsage, 'reads' | 'writes'>): string => `${readsWords(agent.reads)} · ${writesWords(agent.writes)}`;

export function mostReadLine(note: ReadNote, agentName: string, now = Date.now()): string {
  const last = note.lastReadAt === null ? null : `last read ${whenLabel(iso(note.lastReadAt), now)}`;
  return [agentName, folderOf(note.path), last].filter((part) => part !== null && part !== '').join(' · ');
}

export interface QuietAgent {
  agent: AgentMemoryUsage;
  notes: number;
  line: string;
}

function quietLineOf(agent: AgentMemoryUsage): string {
  const bands = agent.notRead.filter((band) => band.notes > 0);
  return bands.map((band, at) => `${at === 0 ? `${countWords(band.notes)} not read` : countWords(band.notes)} in ${String(band.days)} days`).join(' · ');
}

const quietCount = (agent: AgentMemoryUsage): number => agent.notRead.reduce((total, band) => total + band.notes, 0);

export function quietAgents(usage: Pick<OrgMemoryActivity, 'agents'>): QuietAgent[] {
  return usage.agents
    .map((agent) => ({ agent, notes: quietCount(agent), line: quietLineOf(agent) }))
    .filter((row) => row.notes > 0)
    .sort((a, b) => b.notes - a.notes || (a.agent.name ?? a.agent.id).localeCompare(b.agent.name ?? b.agent.id));
}

export const quietValue = (row: QuietAgent): string => notesWords(row.notes);

export const agentsHoldEveryNote = (usage: Pick<OrgMemoryActivity, 'agents' | 'notes'>): boolean => usage.agents.reduce((total, agent) => total + agent.notes, 0) >= usage.notes;

export const notReadShown = (usage: Pick<OrgMemoryActivity, 'agents' | 'notes' | 'people'>): boolean => orgEverRead(usage) && (quietAgents(usage).length > 0 || agentsHoldEveryNote(usage));
