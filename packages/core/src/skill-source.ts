import { createHash } from 'node:crypto';
import { isAbsolute, join, normalize } from 'node:path';
import { isRecord } from './is-record.js';

export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const SKILL_HASH = /^[a-f0-9]{64}$/;
export const SKILL_COMMIT = /^[a-f0-9]{40}$/;
export const SKILL_FILE_MAX = 512 * 1024;
export const SKILL_TOTAL_MAX = 32 * 1024 * 1024;
export const SKILL_FILES_MAX = 512;
export const SKILL_MANIFEST_MAX = 256 * 1024;
export const SKILL_SET_FILE_MAX = 5 * 1024 * 1024;
export const SKILL_SET_SKILLS_MAX = 64;
export const SKILL_SET_MANIFEST_MAX = 16 * 1024 * 1024;

export interface SkillSource {
  repository: string;
  ref: string;
  folder: string;
}

interface SkillFile {
  path: string;
  size: number;
  sha256: string;
  executable?: boolean;
}

export interface SkillGeneration {
  id: string;
  source: (SkillSource & { repositoryId: number; commit: string }) | null;
  createdAt: string;
  skills: { name: string; description: string }[];
  files: SkillFile[];
  release?: string;
  replaces?: string[];
}

export interface SkillActivation {
  generation: string | null;
  loading: string | null;
  rollback?: string | null;
  appliedAt: string | null;
  problem: string | null;
  shadowed: string[];
}

export interface SkillSetSkill {
  name: string;
  revision: number;
  files: readonly { path: string; sha256: string; executable: boolean }[];
}

interface Limits {
  file: number;
  files: number;
  manifest: number;
}

const SOURCE_LIMITS: Limits = { file: SKILL_FILE_MAX, files: SKILL_FILES_MAX, manifest: SKILL_MANIFEST_MAX };
const SET_LIMITS: Limits = { file: SKILL_SET_FILE_MAX, files: SKILL_SET_SKILLS_MAX * SKILL_FILES_MAX, manifest: SKILL_SET_MANIFEST_MAX };

export const skillSourceRoot = (claudeDir: string): string => join(claudeDir, 'metro-github');
export const orgSkillsRoot = (claudeDir: string): string => join(claudeDir, 'metro-skills');
export const skillRelease = (root: string, id: string): string => {
  if (!SKILL_HASH.test(id)) throw new Error('Invalid skills generation.');
  return join(root, 'releases', id);
};

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function skillSetHash(skills: readonly SkillSetSkill[]): string {
  const rows = [...skills]
    .sort((a, b) => byCode(a.name, b.name))
    .map((skill) => [skill.name, skill.revision, [...skill.files].sort((a, b) => byCode(a.path, b.path)).map((file) => [file.path, file.sha256, file.executable])]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

export function skillPath(path: string): boolean {
  const parts = path.split('/');
  return path.length <= 240 && parts.length >= 2 && parts.length <= 8 && SKILL_NAME.test(parts[0] ?? '') &&
    parts.every((part) => /^[A-Za-z0-9_](?:[A-Za-z0-9 ._()-]{0,126}[A-Za-z0-9_.()-])?$/.test(part)) &&
    !parts.slice(1, -1).includes('SKILL.md') && !(parts.length > 2 && parts.at(-1) === 'SKILL.md');
}

function manifestSkill(value: unknown): SkillGeneration['skills'][number] {
  if (!isRecord(value) || typeof value.name !== 'string' || !SKILL_NAME.test(value.name) || typeof value.description !== 'string' || value.description.length > 1024) throw new Error('Invalid skill name or description.');
  return { name: value.name, description: value.description };
}

function fileSize(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) throw new Error('Invalid skills file size.');
  return value;
}

function manifestFile(value: unknown, max: number): SkillFile {
  if (!isRecord(value)) throw new Error('Invalid skills file.');
  if (typeof value.path !== 'string' || !skillPath(value.path) || typeof value.sha256 !== 'string' || !SKILL_HASH.test(value.sha256)) throw new Error('Invalid skills file path or hash.');
  return { path: value.path, size: fileSize(value.size, max), sha256: value.sha256, ...(value.executable === true ? { executable: true } : {}) };
}

function manifestSource(s: unknown): SkillGeneration['source'] {
  if (s === null) return null;
  if (!isRecord(s) || typeof s.repository !== 'string' || typeof s.ref !== 'string' || typeof s.folder !== 'string' || typeof s.repositoryId !== 'number' || typeof s.commit !== 'string' || !SKILL_COMMIT.test(s.commit)) throw new Error('Invalid skills provenance.');
  return { repository: s.repository, ref: s.ref, folder: s.folder, repositoryId: s.repositoryId, commit: s.commit };
}

function releaseOf(raw: unknown, id: string): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.length > 1024 || raw.includes('\0') || !isAbsolute(raw) || normalize(raw) !== raw || !raw.endsWith(`/releases/${id}`)) throw new Error('Invalid skills release.');
  return raw;
}

function replacesOf(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  const names = Array.isArray(raw) ? raw.filter((name): name is string => typeof name === 'string' && SKILL_NAME.test(name)) : [];
  if (!Array.isArray(raw) || names.length !== raw.length || names.length > SKILL_SET_SKILLS_MAX) throw new Error('Invalid skills replacement list.');
  return names;
}

function checkFiles(skills: SkillGeneration['skills'], files: SkillFile[]): void {
  if (files.reduce((sum, file) => sum + file.size, 0) > SKILL_TOTAL_MAX || new Set(files.map((f) => f.path.toLowerCase())).size !== files.length || new Set(skills.map((s) => s.name)).size !== skills.length) throw new Error('Duplicate or oversized skills files.');
  if (files.some((f) => !skills.some((s) => f.path.startsWith(`${s.name}/`))) || skills.some((s) => !files.some((f) => f.path === `${s.name}/SKILL.md`))) throw new Error('Every skill needs its own SKILL.md.');
}

function boundedGeneration(generation: SkillGeneration, max: number): SkillGeneration {
  if (Buffer.byteLength(JSON.stringify(generation)) > max) throw new Error('Skills manifest is too large.');
  return generation;
}

function generationRecord(raw: unknown): Record<string, unknown> & { id: string; createdAt: string; skills: unknown[]; files: unknown[] } {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !SKILL_HASH.test(raw.id) || typeof raw.createdAt !== 'string' || !Array.isArray(raw.skills) || !Array.isArray(raw.files)) throw new Error('Invalid skills manifest.');
  return { ...raw, id: raw.id, createdAt: raw.createdAt, skills: raw.skills, files: raw.files };
}

export function skillGeneration(input: unknown): SkillGeneration {
  const raw = generationRecord(input);
  const release = releaseOf(raw.release, raw.id);
  const limits = release === undefined ? SOURCE_LIMITS : SET_LIMITS;
  if (raw.skills.length > SKILL_SET_SKILLS_MAX || raw.files.length > limits.files) throw new Error('Skills manifest is too large.');
  const skills = raw.skills.map(manifestSkill);
  const files = raw.files.map((file) => manifestFile(file, limits.file));
  const source = manifestSource(raw.source);
  if (source !== null && release !== undefined) throw new Error('Invalid skills provenance.');
  checkFiles(skills, files);
  if (source === null && release === undefined) checkFiles([], files);
  const generation: SkillGeneration = { id: raw.id, source, createdAt: raw.createdAt, skills, files };
  const replaces = replacesOf(raw.replaces);
  if (release !== undefined) generation.release = release;
  if (replaces !== undefined) generation.replaces = replaces;
  return boundedGeneration(generation, limits.manifest);
}
