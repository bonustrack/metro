import { isRecord, recordOf } from '../read.js';
import { fetchClaudeProjects, fetchMemoryProject, saveSessionFile } from '../api/claude.js';
import { fetchAgentSessions, fetchSessionRaw } from '../api/agent-sessions.js';
import { fetchBundle, restoreBundle } from '../api/bundle.js';
import { applyOrgSkills, gatherOrgSkills, type RefusedSkill } from './org-skills.js';
import { gatherAgentMemory, landAgentMemory, type RefusedNote } from './agent-memory.js';
import type { PackedChannel, PackedSession, Payload, Section } from './pack.js';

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

const SESSION_BYTES_MAX = 512 * 1024 * 1024;
const AGENT_PROJECT = '-home-agent';

async function gatherSessions(agent: string, leftOut: string[]): Promise<PackedSession[]> {
  const out: PackedSession[] = [];
  for (const session of (await fetchAgentSessions(agent)).sessions) {
    if (session.bytes > SESSION_BYTES_MAX) leftOut.push(session.title === '' ? session.id : session.title);
    else out.push({ project: AGENT_PROJECT, id: session.id, text: await fetchSessionRaw(agent, session.id) });
  }
  return out;
}

const picked = <T>(sections: Set<Section>, section: Section, items: T[] | undefined): T[] => (sections.has(section) ? (items ?? []) : []);

async function gatherClaude(sections: Set<Section>, leftOut: string[], home: SkillHome): Promise<Pick<Payload, 'skills' | 'memory' | 'sessions'>> {
  const out: Pick<Payload, 'skills' | 'memory' | 'sessions'> = {};
  if (sections.has('skills')) out.skills = await gatherOrgSkills(home.agent);
  if (sections.has('memory')) out.memory = await gatherAgentMemory(home.agent);
  if (sections.has('sessions')) out.sessions = await gatherSessions(home.agent, leftOut);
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

async function keptIds(agent: string, mode: Mode): Promise<Set<string>> {
  if (mode !== 'append') return new Set();
  return new Set((await fetchAgentSessions(agent)).sessions.map((session) => session.id));
}

async function applySessions(files: PackedSession[], mode: Mode, agent: string): Promise<{ written: number; skipped: number }> {
  if (files.length === 0) return { written: 0, skipped: 0 };
  const known = (await fetchClaudeProjects()).map((project) => project.id);
  const projects = new Set(known);
  const kept = await keptIds(agent, mode);
  let written = 0;
  for (const file of files) {
    const project = targetProject(file, projects, known[0] ?? '');
    if (project === '' || kept.has(file.id)) continue;
    await saveSessionFile(project, file.id, file.text);
    written += 1;
  }
  return { written, skipped: files.length - written };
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
  const memory = await landAgentMemory(home.agent, picked(sections, 'memory', payload.memory), mode, fetchMemoryProject);
  const sessions = await applySessions(picked(sections, 'sessions', payload.sessions), mode, home.agent);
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
