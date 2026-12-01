import { filled, isRecord, str } from '../read.js';

export const METRO_SKILLS = ['metro', 'stage', 'memory'] as const;

export interface LoadedSkill {
  name: string;
  revision: number | null;
  shadowed: boolean;
}

export interface RefusedSkill {
  name: string;
  reason: string;
}

export interface MovedSkill {
  name: string;
  as: string;
}

export interface SkillMove {
  imported: MovedSkill[];
  refused: RefusedSkill[];
  source: { problem: string } | null;
}

export interface BoxSkillSync {
  set: string | null;
  skills: LoadedSkill[];
  loadedAt: number | null;
  problem: string | null;
  imported: SkillMove | null;
}

const revisionOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null);

function timeOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
}

function loadedOf(value: unknown): LoadedSkill | null {
  if (typeof value === 'string') return value === '' ? null : { name: value, revision: null, shadowed: false };
  if (!isRecord(value) || filled(value.name) === null) return null;
  return { name: str(value.name), revision: revisionOf(value.revision), shadowed: value.shadowed === true };
}

const listOf = <T>(value: unknown, of: (item: unknown) => T | null): T[] => (Array.isArray(value) ? value.map(of).filter((item): item is T => item !== null) : []);

function refusedOf(value: unknown): RefusedSkill | null {
  if (!isRecord(value) || filled(value.name) === null) return null;
  return { name: str(value.name), reason: filled(value.reason) ?? 'The organization refused it.' };
}

function movedOf(value: unknown): MovedSkill | null {
  if (!isRecord(value) || filled(value.name) === null) return null;
  return { name: str(value.name), as: filled(value.as) ?? str(value.name) };
}

function sourceOf(value: unknown): SkillMove['source'] {
  if (!isRecord(value) || value.status === 'ok') return null;
  return { problem: filled(value.problem) ?? 'The organization could not sync it.' };
}

function moveOf(value: unknown): SkillMove | null {
  if (value === true) return { imported: [], refused: [], source: null };
  if (!isRecord(value)) return null;
  return { imported: listOf(value.imported, movedOf), refused: listOf(value.refused, refusedOf), source: sourceOf(value.source) };
}

export function toBoxSkillSync(value: unknown): BoxSkillSync | null {
  if (!isRecord(value)) return null;
  return {
    set: filled(value.set),
    skills: listOf(value.skills, loadedOf),
    loadedAt: timeOf(value.loadedAt),
    problem: filled(value.problem),
    imported: moveOf(value.imported),
  };
}
