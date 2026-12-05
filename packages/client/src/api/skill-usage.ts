import { filled, isRecord } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { orgCall } from './org-connectors.js';

export type UsageDays = 7 | 30;

export type SkillUseBy = 'model' | 'person';

export type SkillThread = 'main' | 'worker' | 'chat';

export type SkillUseOrigin = 'box' | 'key';

export interface DayUses {
  day: string;
  uses: number;
}

export interface UsesRow {
  id: string;
  name: string;
  uses: number;
  lastUsedAt: string | null;
  agents: number;
}

export interface SkillUses extends UsesRow {
  createdAt: string;
}

export interface AgentUses {
  id: string;
  name: string | null;
  uses: number;
  skills: number;
}

interface UsageHead {
  days: UsageDays;
  since: string;
  total: number;
  perDay: DayUses[];
}

export interface SkillsUsage extends UsageHead {
  skills: SkillUses[];
  builtins: UsesRow[];
  agents: AgentUses[];
}

export interface SkillAgentUses {
  id: string;
  name: string | null;
  uses: number;
  lastUsedAt: string;
}

export interface SkillUse {
  id: string;
  at: string;
  agent: string;
  agentName: string | null;
  by: SkillUseBy;
  thread: SkillThread | null;
  origin: SkillUseOrigin;
  revision: number;
}

export interface SkillUsage extends UsageHead {
  agents: SkillAgentUses[];
  recent: SkillUse[];
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const THREADS: readonly SkillThread[] = ['main', 'worker', 'chat'];

const unexpected = (): Error => new Error('Metro returned an unexpected response.');
const base = (): string => `${builtInDaemon()}/api/skills`;

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const time = (value: unknown): string | null => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null);
const id = (value: unknown): string | null => filled(value);
const daysOf = (value: unknown): UsageDays | null => (value === 7 || value === 30 ? value : null);
const threadOf = (value: unknown): SkillThread | null => THREADS.find((thread) => thread === value) ?? null;
const kept = <T>(rows: unknown, read: (value: unknown) => T | null): T[] => (Array.isArray(rows) ? rows.map(read).filter((row): row is T => row !== null) : []);

function dayOf(value: unknown): DayUses | null {
  if (!isRecord(value) || typeof value.day !== 'string' || !DAY_RE.test(value.day)) return null;
  return { day: value.day, uses: count(value.uses) };
}

function usesRowOf(value: unknown): UsesRow | null {
  if (!isRecord(value)) return null;
  const skill = id(value.id);
  if (skill === null || typeof value.name !== 'string') return null;
  return { id: skill, name: value.name, uses: count(value.uses), lastUsedAt: time(value.lastUsedAt), agents: count(value.agents) };
}

function skillUsesOf(value: unknown): SkillUses | null {
  const row = usesRowOf(value);
  const createdAt = isRecord(value) ? time(value.createdAt) : null;
  return row === null || createdAt === null ? null : { ...row, createdAt };
}

function agentUsesOf(value: unknown): AgentUses | null {
  const agent = isRecord(value) ? id(value.id) : null;
  if (!isRecord(value) || agent === null) return null;
  return { id: agent, name: filled(value.name), uses: count(value.uses), skills: count(value.skills) };
}

function skillAgentOf(value: unknown): SkillAgentUses | null {
  const agent = isRecord(value) ? id(value.id) : null;
  const lastUsedAt = isRecord(value) ? time(value.lastUsedAt) : null;
  if (!isRecord(value) || agent === null || lastUsedAt === null) return null;
  return { id: agent, name: filled(value.name), uses: count(value.uses), lastUsedAt };
}

function useOf(value: unknown): SkillUse | null {
  if (!isRecord(value)) return null;
  const use = id(value.id);
  const agent = id(value.agent);
  const at = time(value.at);
  if (use === null || agent === null || at === null) return null;
  return {
    id: use,
    at,
    agent,
    agentName: filled(value.agentName),
    by: value.by === 'person' ? 'person' : 'model',
    thread: threadOf(value.thread),
    origin: value.origin === 'key' ? 'key' : 'box',
    revision: count(value.revision),
  };
}

function headOf(body: unknown): UsageHead & { body: Record<string, unknown> } {
  const days = isRecord(body) ? daysOf(body.days) : null;
  const since = isRecord(body) ? time(body.since) : null;
  if (!isRecord(body) || days === null || since === null || !Array.isArray(body.perDay)) throw unexpected();
  return { days, since, total: count(body.total), perDay: kept(body.perDay, dayOf), body };
}

export function toSkillsUsage(value: unknown): SkillsUsage {
  const { body, ...head } = headOf(value);
  return { ...head, skills: kept(body.skills, skillUsesOf), builtins: kept(body.builtins, usesRowOf), agents: kept(body.agents, agentUsesOf) };
}

export function toSkillUsage(value: unknown): SkillUsage {
  const { body, ...head } = headOf(value);
  return { ...head, agents: kept(body.agents, skillAgentOf), recent: kept(body.recent, useOf) };
}

const daysQuery = (days: UsageDays): string => `?days=${String(days)}`;

export const fetchSkillsUsage = async (days: UsageDays, signal?: AbortSignal): Promise<SkillsUsage> =>
  toSkillsUsage(await orgCall({ method: 'GET', base: base(), path: `/usage${daysQuery(days)}`, signal }));

export const fetchSkillUsage = async (skill: string, days: UsageDays, signal?: AbortSignal): Promise<SkillUsage> =>
  toSkillUsage(await orgCall({ method: 'GET', base: base(), path: `/${encodeURIComponent(skill)}/usage${daysQuery(days)}`, signal }));
