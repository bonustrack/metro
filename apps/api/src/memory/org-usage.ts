import {
  liveNotesPerAgent,
  memoryAgentsOf,
  memoryReadsByPeople,
  memoryReadsPerAgent,
  memoryReadsPerDay,
  memoryWritesPerAgent,
  memoryWritesPerDay,
  mostReadNotes,
  type AgentNotesLoad,
  type AgentReads,
  type AgentWrites,
  type MemoryAgentRow,
  type MostReadNote,
  type PeopleReads,
} from '@metro-labs/connectors/db/memory-usage';
import { sealKey, type MemoryDeps } from '@metro-labs/connectors/memory-model';
import { memoryKeys, openPath } from '@metro-labs/connectors/memory-seal';
import { accessOf, mayStore, shownIds } from '../roles/access.js';
import type { Caller } from './model.js';
import { perDayOf, sumOf, usageWindow, type DayUsage, type Days } from './usage.js';

const MOST_READ = 10;

type AgentKind = 'box' | 'remote';

interface NotRead {
  days: 30 | 60 | 90;
  notes: number;
}

interface AgentUsage {
  id: string;
  name: string | null;
  kind: AgentKind;
  notes: number;
  bytes: number;
  reads: number;
  writes: number;
  lastReadAt: number | null;
  lastWriteAt: number | null;
  notRead: NotRead[];
}

interface ReadNote {
  agent: string;
  note: string;
  path: string;
  reads: number;
  lastReadAt: number;
}

export interface OrgMemoryUsage {
  days: Days;
  since: number;
  reads: number;
  writes: number;
  notes: number;
  bytes: number;
  perDay: DayUsage[];
  agents: AgentUsage[];
  people: PeopleReads;
  mostRead: ReadNote[];
}

type Load = Omit<AgentNotesLoad, 'agent'>;
type Reads = Omit<AgentReads, 'agent'>;
type Writes = Omit<AgentWrites, 'agent'>;

const NO_LOAD: Load = { notes: 0, bytes: 0, notRead30: 0, notRead60: 0, notRead90: 0 };
const NO_READS: Reads = { reads: 0, lastReadAt: null };
const NO_WRITES: Writes = { writes: 0, lastWriteAt: null };

function agentUsage(agent: MemoryAgentRow, load: Load, reads: Reads, writes: Writes): AgentUsage {
  return {
    id: agent.id,
    name: agent.name,
    kind: agent.kind === 'remote' ? 'remote' : 'box',
    notes: load.notes,
    bytes: load.bytes,
    reads: reads.reads,
    writes: writes.writes,
    lastReadAt: reads.lastReadAt,
    lastWriteAt: writes.lastWriteAt,
    notRead: [
      { days: 30, notes: load.notRead30 },
      { days: 60, notes: load.notRead60 },
      { days: 90, notes: load.notRead90 },
    ],
  };
}

const byAgent = <T extends { agent: string }>(rows: readonly T[]): Map<string, T> => new Map(rows.map((row) => [row.agent, row]));

const byNotes = (a: AgentUsage, b: AgentUsage): number => b.notes - a.notes || (a.name ?? a.id).localeCompare(b.name ?? b.id) || (a.id < b.id ? -1 : 1);

function openedPaths(deps: MemoryDeps, owner: string, rows: readonly MostReadNote[]): ReadNote[] {
  if (rows.length === 0) return [];
  const keys = memoryKeys(sealKey(deps));
  return rows.map((row) => ({ agent: row.agent, note: row.note, path: openPath(keys, { owner, space: row.agent, note: row.note }, row.path), reads: row.reads, lastReadAt: row.lastReadAt }));
}

export async function orgMemoryUsage(deps: MemoryDeps, caller: Caller, rawDays: string | null): Promise<OrgMemoryUsage> {
  const db = deps.db();
  const access = await accessOf(db, caller.session);
  const stores = shownIds(access, access.stores);
  const window = usageWindow(caller.owner, rawDays, deps.now());
  const range = { ...window.range, ...(stores === undefined ? {} : { stores }) };
  const [shown, live, reads, writes, readDays, writeDays, top, people] = await Promise.all([
    memoryAgentsOf(db, caller.owner),
    liveNotesPerAgent(db, caller.owner, deps.now()),
    memoryReadsPerAgent(db, range),
    memoryWritesPerAgent(db, range),
    memoryReadsPerDay(db, range),
    memoryWritesPerDay(db, range),
    mostReadNotes(db, range, MOST_READ),
    memoryReadsByPeople(db, range),
  ]);
  const agents = shown.filter((agent) => mayStore(access, agent.id));
  const loads = live.filter((load) => mayStore(access, load.agent));
  const perDay = perDayOf(window, readDays, writeDays);
  const loadOf = byAgent(loads);
  const readsOf = byAgent(reads);
  const writesOf = byAgent(writes);
  const rows = agents.map((agent) => agentUsage(agent, loadOf.get(agent.id) ?? NO_LOAD, readsOf.get(agent.id) ?? NO_READS, writesOf.get(agent.id) ?? NO_WRITES)).sort(byNotes);
  return {
    days: window.days,
    since: range.since,
    reads: sumOf(perDay, 'reads'),
    writes: sumOf(perDay, 'writes'),
    notes: loads.reduce((total, load) => total + load.notes, 0),
    bytes: loads.reduce((total, load) => total + load.bytes, 0),
    perDay,
    agents: rows,
    people,
    mostRead: openedPaths(deps, caller.owner, top),
  };
}
