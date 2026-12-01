import { isRecord, recordOf } from '../read.js';
import {
  createClaudeSkill,
  fetchClaudeProjects,
  fetchClaudeSessions,
  fetchClaudeSkill,
  fetchClaudeSkills,
  fetchMemory,
  fetchMemoryFile,
  fetchSessionFile,
  saveClaudeSkill,
  saveMemoryFile,
  saveSessionFile,
} from '../api/claude.js';
import { fetchBundle, restoreBundle } from '../api/bundle.js';
import type { RefusedSkill } from '../api/box-skills.js';
import { applyOrgSkills, gatherOrgSkills, type SkillsLanded } from './org-skills.js';
import type { PackedChannel, PackedMemory, PackedSession, PackedSkill, Payload, Section } from './pack.js';

export type Mode = 'append' | 'overwrite';

export interface LocalAgent {
  id: string;
  name: string;
}

export type SkillHome = { kind: 'box' } | { kind: 'org'; agent: string; admin: boolean };

export const BOX_SKILLS: SkillHome = { kind: 'box' };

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

async function gatherSkills(): Promise<PackedSkill[]> {
  const listing = await fetchClaudeSkills();
  const out: PackedSkill[] = [];
  for (const skill of listing.skills) {
    if (!skill.editable) continue;
    const full = await fetchClaudeSkill(skill.id);
    if (full.text !== '') out.push({ place: 'This machine', name: skill.name, text: full.text });
  }
  return out;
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
  if (sections.has('skills')) out.skills = home.kind === 'org' ? await gatherOrgSkills(home.agent) : await gatherSkills();
  if (sections.has('memory')) out.memory = await gatherMemory();
  if (sections.has('sessions')) out.sessions = await gatherSessions(leftOut);
  return out;
}

interface Gathered {
  payload: Payload;
  leftOut: string[];
}

export async function gatherPayload(agent: LocalAgent, sections: Set<Section>, now: string, home: SkillHome = BOX_SKILLS): Promise<Gathered> {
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

async function applySkills(skills: PackedSkill[], mode: Mode): Promise<SkillsLanded> {
  if (skills.length === 0) return { written: 0, skipped: 0, refused: [] };
  const listing = await fetchClaudeSkills();
  let written = 0;
  let skipped = 0;
  for (const skill of skills) {
    const here = listing.skills.find((s) => s.name === skill.name && s.managed !== true);
    if (here !== undefined && mode === 'append') {
      skipped += 1;
      continue;
    }
    if (here !== undefined) {
      await saveClaudeSkill(here.id, skill.text, null);
      written += 1;
      continue;
    }
    const made = await createClaudeSkill(skill.name);
    await saveClaudeSkill(made.id, skill.text, null);
    written += 1;
  }
  return { written, skipped, refused: [] };
}

const applyAnySkills = (skills: PackedSkill[], mode: Mode, home: SkillHome): Promise<SkillsLanded> =>
  home.kind === 'org' ? applyOrgSkills(home.agent, skills, home.admin) : applySkills(skills, mode);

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

export async function applyPayload(
  payload: Payload,
  sections: Set<Section>,
  mode: Mode,
  agent: LocalAgent,
  home: SkillHome = BOX_SKILLS,
): Promise<Applied> {
  const moved = await applyStations(payload, sections, mode, agent);
  const skills = await applyAnySkills(picked(sections, 'skills', payload.skills), mode, home);
  const wanted = picked(sections, 'memory', payload.memory);
  const transcripts = picked(sections, 'sessions', payload.sessions);
  const known = wanted.length === 0 && transcripts.length === 0 ? [] : (await fetchClaudeProjects()).map((p) => p.id);
  const memory = await applyMemory(wanted, mode, known);
  const sessions = await applySessions(transcripts, mode, known);
  return {
    ...moved,
    skills: skills.written,
    memory: memory.written,
    sessions: sessions.written,
    skipped: skills.skipped + memory.skipped + sessions.skipped,
    refused: skills.refused,
  };
}
