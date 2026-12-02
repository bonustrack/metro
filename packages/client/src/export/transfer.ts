import { isRecord, recordOf } from '../read.js';
import {
  type ClaudeProject,
  fetchClaudeProjects,
  fetchClaudeSessions,
  fetchMemory,
  fetchMemoryFile,
  fetchSessionFile,
  saveMemoryFile,
  saveSessionFile,
} from '../api/claude.js';
import { fetchBundle, restoreBundle } from '../api/bundle.js';
import type { RefusedSkill } from '../api/box-skills.js';
import { applyOrgSkills, gatherOrgSkills } from './org-skills.js';
import { applyMovedMemory, memoryMoved, type MemoryLanded, type RefusedNote } from './agent-memory.js';
import type { PackedChannel, PackedMemory, PackedSession, Payload, Section } from './pack.js';

export type Mode = 'append' | 'overwrite';

export interface LocalAgent {
  id: string;
  name: string;
}

export interface SkillHome {
  agent: string;
  admin: boolean;
}

function channelsOf(stations: unknown[]): PackedChannel[] {
  return stations.map((raw) => {
    const s = recordOf(raw);
    return {
      station: typeof s.station === 'string' ? s.station : '',
      id: typeof s.id === 'string' ? s.id : '',
      allowlist: Array.isArray(s.allowlist) ? s.allowlist.map(String) : null,
      ...(s.enabled === false ? { enabled: false } : {}),
      ...(isRecord(s.policy) ? { policy: s.policy } : {}),
      config: recordOf(s.config),
    };
  });
}

const INDEX = 'MEMORY.md';

async function gatherMemory(): Promise<PackedMemory[]> {
  const projects = await fetchClaudeProjects();
  const out: PackedMemory[] = [];
  for (const project of projects) {
    const listing = await fetchMemory(project.id);
    if (listing.index !== null) out.push({ project: project.id, name: INDEX, text: listing.index });
    for (const file of listing.files)
      out.push({ project: project.id, name: file.name, text: await fetchMemoryFile(project.id, file.name), ...(file.modifiedAt === '' ? {} : { modifiedAt: file.modifiedAt }) });
  }
  return out;
}

async function memoryNames(project: string): Promise<Set<string>> {
  const listing = await fetchMemory(project);
  return new Set([...listing.files.map((f) => f.name), ...(listing.index === null ? [] : [INDEX])]);
}

const SESSION_BYTES_MAX = 512 * 1024 * 1024;

async function gatherSessions(leftOut: string[]): Promise<PackedSession[]> {
  const projects = await fetchClaudeProjects();
  const out: PackedSession[] = [];
  for (const project of projects) {
    for (const session of await fetchClaudeSessions(project.id)) {
      if (session.bytes > SESSION_BYTES_MAX) leftOut.push(session.title === '' ? session.id : session.title);
      else out.push({ project: project.id, id: session.id, text: await fetchSessionFile(project.id, session.id) });
    }
  }
  return out;
}

const picked = <T>(sections: Set<Section>, section: Section, items: T[] | undefined): T[] => (sections.has(section) ? (items ?? []) : []);

async function gatherClaude(sections: Set<Section>, leftOut: string[], home: SkillHome): Promise<Pick<Payload, 'skills' | 'memory' | 'sessions'>> {
  const out: Pick<Payload, 'skills' | 'memory' | 'sessions'> = {};
  if (sections.has('skills')) out.skills = await gatherOrgSkills(home.agent);
  if (sections.has('memory')) out.memory = await gatherMemory();
  if (sections.has('sessions')) out.sessions = await gatherSessions(leftOut);
  return out;
}

interface Gathered {
  payload: Payload;
  leftOut: string[];
}

export async function gatherPayload(agent: LocalAgent, sections: Set<Section>, now: string, home: SkillHome): Promise<Gathered> {
  const payload: Payload = { version: 1, exportedAt: now, agent: { id: agent.id, name: agent.name } };
  if (sections.has('channels')) payload.channels = channelsOf((await fetchBundle(agent.id)).agent.stations);
  const leftOut: string[] = [];
  return { payload: { ...payload, ...(await gatherClaude(sections, leftOut, home)) }, leftOut };
}

export interface Applied {
  channels: number;
  skills: number;
  memory: number;
  sessions: number;
  skipped: number;
  refused: RefusedSkill[];
  refusedNotes: RefusedNote[];
}

async function applyStations(
  payload: Payload,
  sections: Set<Section>,
  mode: Mode,
  agent: LocalAgent,
): Promise<{ channels: number }> {
  const channels = picked(sections, 'channels', payload.channels);
  if (channels.length === 0) return { channels: 0 };
  await restoreBundle({
    version: 1,
    mode,
    agent: { id: agent.id, name: agent.name, stations: channels },
  });
  return { channels: channels.length };
}

const targetProject = (file: { project: string }, projects: Set<string>, fallback: string): string =>
  projects.has(file.project) || fallback === '' ? file.project : fallback;

interface Placed<F> {
  key: (file: F) => string;
  present: (project: string, exists: boolean) => Promise<Set<string>>;
  write: (project: string, file: F) => Promise<void>;
}

async function applyPlaced<F extends { project: string }>(
  files: F[],
  mode: Mode,
  known: string[],
  how: Placed<F>,
): Promise<{ written: number; skipped: number }> {
  const projects = new Set(known);
  const seen = new Map<string, Set<string>>();
  let written = 0;
  let skipped = 0;
  for (const file of files) {
    const project = targetProject(file, projects, known[0] ?? '');
    if (project === '') {
      skipped += 1;
      continue;
    }
    if (!seen.has(project)) seen.set(project, await how.present(project, projects.has(project)));
    if (mode === 'append' && seen.get(project)?.has(how.key(file)) === true) {
      skipped += 1;
      continue;
    }
    await how.write(project, file);
    written += 1;
  }
  return { written, skipped };
}

const applyMemory = (files: PackedMemory[], mode: Mode, known: string[]): Promise<{ written: number; skipped: number }> =>
  applyPlaced(files, mode, known, {
    key: (file) => file.name,
    present: (project) => memoryNames(project),
    write: (project, file) => saveMemoryFile(project, file.name, file.text, file.modifiedAt),
  });

const applySessions = (files: PackedSession[], mode: Mode, known: string[]): Promise<{ written: number; skipped: number }> =>
  applyPlaced(files, mode, known, {
    key: (file) => file.id,
    present: async (project, exists) => new Set(exists ? (await fetchClaudeSessions(project)).map((s) => s.id) : []),
    write: (project, file) => saveSessionFile(project, file.id, file.text),
  });

async function landMemory(files: PackedMemory[], mode: Mode, agent: string, known: () => Promise<ClaudeProject[]>): Promise<MemoryLanded> {
  if (files.length === 0) return { written: 0, skipped: 0, refused: [] };
  if (await memoryMoved(agent)) return applyMovedMemory(agent, files, mode, (await known()).find((project) => project.memoryMoved)?.id ?? null);
  return { ...(await applyMemory(files, mode, (await known()).map((project) => project.id))), refused: [] };
}

export async function applyPayload(
  payload: Payload,
  sections: Set<Section>,
  mode: Mode,
  agent: LocalAgent,
  home: SkillHome,
): Promise<Applied> {
  const stations = await applyStations(payload, sections, mode, agent);
  const skills = await applyOrgSkills(home.agent, picked(sections, 'skills', payload.skills), home.admin);
  const transcripts = picked(sections, 'sessions', payload.sessions);
  let projects: Promise<ClaudeProject[]> | null = null;
  const known = (): Promise<ClaudeProject[]> => (projects ??= fetchClaudeProjects());
  const memory = await landMemory(picked(sections, 'memory', payload.memory), mode, home.agent, known);
  const sessions = await applySessions(transcripts, mode, transcripts.length === 0 ? [] : (await known()).map((project) => project.id));
  return {
    ...stations,
    skills: skills.written,
    memory: memory.written,
    sessions: sessions.written,
    skipped: skills.skipped + memory.skipped + sessions.skipped,
    refused: skills.refused,
    refusedNotes: memory.refused,
  };
}
