import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isRecord } from '@metro-labs/core/is-record';
import { SKILL_HASH, SKILL_MANIFEST_MAX, SKILL_NAME, SKILL_SET_FILE_MAX, SKILL_SET_MANIFEST_MAX, skillGeneration, skillPath, skillSetHash, type SkillGeneration } from '@metro-labs/core/skill-source';
import { readFileSync as readAgentFile, statSync as statAgentFile } from '../agent-user/agent-fs.js';
import { writeHomeText } from '../agent-user/home-fs.js';
import { agentUserExpected } from '../agent-user/user.js';
import { agentsDir } from '../agents/files.js';

const OPEN_DIR = 0o755;
const PLAIN_FILE = 0o644;
const STAGING = '.staging-';

export interface SetSkill {
  name: string;
  description: string;
  revision: number;
}

export interface StagedSet {
  generation: SkillGeneration;
  skills: SetSkill[];
  contents: Map<string, Buffer>;
}

export interface RunnerStatus {
  generation: string | null;
  appliedAt: string | null;
  problem: string | null;
  shadowed: string[];
}

export function skillsHome(): string {
  const explicit = process.env.METRO_SKILLS_DIR?.trim();
  if (explicit !== undefined && explicit !== '') return explicit;
  return agentUserExpected() ? join(homedir(), 'skills') : join(dirname(agentsDir()), 'skills');
}

export const releasesOf = (home: string): string => join(home, 'releases');

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function setFile(skill: string, raw: unknown, contents: Map<string, Buffer>): { path: string; size: number; sha256: string; executable: boolean } {
  if (!isRecord(raw) || typeof raw.path !== 'string' || typeof raw.base64 !== 'string' || typeof raw.sha256 !== 'string') throw new Error('api.metro.box sent a skill file Metro cannot read.');
  const path = `${skill}/${raw.path}`;
  const bytes = Buffer.from(raw.base64, 'base64');
  if (!skillPath(path) || bytes.byteLength > SKILL_SET_FILE_MAX || bytes.byteLength !== raw.size || sha256(bytes) !== raw.sha256) throw new Error('api.metro.box sent a skill file that does not match its size or hash.');
  contents.set(path, bytes);
  return { path, size: bytes.byteLength, sha256: raw.sha256, executable: raw.executable === true };
}

function setSkill(raw: unknown, contents: Map<string, Buffer>): SetSkill & { files: ReturnType<typeof setFile>[] } {
  if (!isRecord(raw) || typeof raw.name !== 'string' || !SKILL_NAME.test(raw.name) || typeof raw.description !== 'string' || typeof raw.revision !== 'number' || !Array.isArray(raw.files)) throw new Error('api.metro.box sent a skill Metro cannot read.');
  const name = raw.name;
  return { name, description: raw.description, revision: raw.revision, files: raw.files.map((file: unknown) => setFile(name, file, contents)) };
}

export function deliveredSet(answer: Record<string, unknown>, home: string, now: Date): StagedSet {
  if (typeof answer.set !== 'string' || !SKILL_HASH.test(answer.set) || !Array.isArray(answer.skills)) throw new Error('api.metro.box sent a skill set Metro cannot read.');
  const contents = new Map<string, Buffer>();
  const skills = answer.skills.map((skill: unknown) => setSkill(skill, contents));
  const relative = skills.map((skill) => ({ ...skill, files: skill.files.map((file) => ({ ...file, path: file.path.slice(skill.name.length + 1) })) }));
  if (skillSetHash(relative) !== answer.set) throw new Error('api.metro.box sent a skill set that does not match its hash.');
  const generation = skillGeneration({
    id: answer.set,
    source: null,
    createdAt: now.toISOString(),
    release: join(releasesOf(home), answer.set),
    skills: skills.map((skill) => ({ name: skill.name, description: skill.description })),
    files: skills.flatMap((skill) => skill.files.map((file) => ({ path: file.path, size: file.size, sha256: file.sha256, ...(file.executable ? { executable: true } : {}) }))),
  });
  return { generation, skills: skills.map(({ name, description, revision }) => ({ name, description, revision })), contents };
}

export function emptySet(home: string, now: Date): StagedSet {
  const id = skillSetHash([]);
  return { generation: skillGeneration({ id, source: null, createdAt: now.toISOString(), release: join(releasesOf(home), id), skills: [], files: [] }), skills: [], contents: new Map() };
}

function openDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: OPEN_DIR });
  chmodSync(path, OPEN_DIR);
}

function filesUnder(dir: string, prefix = ''): Map<string, string> | null {
  const found = new Map<string, string>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relative = `${prefix}${entry.name}`;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const inner = filesUnder(path, `${relative}/`);
      if (inner === null) return null;
      for (const [file, hash] of inner) found.set(file, hash);
    } else if (entry.isFile()) found.set(relative, sha256(readFileSync(path)));
    else return null;
  }
  return found;
}

function intact(release: string, generation: SkillGeneration): boolean {
  try {
    if (!lstatSync(release).isDirectory()) return false;
    const found = filesUnder(release);
    return found !== null && found.size === generation.files.length && generation.files.every((file) => found.get(file.path) === file.sha256);
  } catch {
    return false;
  }
}

export function stageRelease(home: string, staged: StagedSet): void {
  const releases = releasesOf(home);
  openDir(home);
  openDir(releases);
  const target = join(releases, staged.generation.id);
  if (existsSync(target) && intact(target, staged.generation)) return;
  const staging = join(releases, `${STAGING}${staged.generation.id}-${String(process.pid)}`);
  rmSync(staging, { recursive: true, force: true });
  openDir(staging);
  for (const file of staged.generation.files) {
    const path = join(staging, file.path);
    let parent = staging;
    for (const part of file.path.split('/').slice(0, -1)) openDir((parent = join(parent, part)));
    const mode = file.executable === true ? OPEN_DIR : PLAIN_FILE;
    writeFileSync(path, staged.contents.get(file.path) ?? Buffer.alloc(0), { mode });
    chmodSync(path, mode);
  }
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);
}

export function pruneReleases(home: string, keep: ReadonlySet<string>): string[] {
  const releases = releasesOf(home);
  if (!existsSync(releases)) return [];
  const removed: string[] = [];
  for (const name of readdirSync(releases)) {
    if (keep.has(name) || (!SKILL_HASH.test(name) && !name.startsWith(STAGING))) continue;
    rmSync(join(releases, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

function agentJson(path: string, max = SKILL_MANIFEST_MAX): unknown {
  try {
    if (statAgentFile(path).size > max) return null;
    return JSON.parse(readAgentFile(path, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

export function runnerStatus(root: string): RunnerStatus | null {
  const raw = agentJson(join(root, 'status.json'));
  if (!isRecord(raw)) return null;
  return {
    generation: typeof raw.generation === 'string' && SKILL_HASH.test(raw.generation) ? raw.generation : null,
    appliedAt: typeof raw.appliedAt === 'string' ? raw.appliedAt : null,
    problem: typeof raw.problem === 'string' ? raw.problem.slice(0, 300) : null,
    shadowed: Array.isArray(raw.shadowed) ? raw.shadowed.filter((name): name is string => typeof name === 'string').slice(0, 64) : [],
  };
}

const offerKey = (id: unknown, release: unknown, replaces: unknown): string => JSON.stringify([id, release ?? null, replaces ?? []]);

export function offerSet(root: string, generation: SkillGeneration, replaces: readonly string[]): boolean {
  const offered: SkillGeneration = replaces.length === 0 ? generation : { ...generation, replaces: [...replaces].sort() };
  const pending = agentJson(join(root, 'pending.json'), SKILL_SET_MANIFEST_MAX);
  if (isRecord(pending) && offerKey(pending.id, pending.release, pending.replaces) === offerKey(offered.id, offered.release, offered.replaces)) return false;
  writeHomeText(join(root, 'pending.json'), JSON.stringify(offered), 0o600);
  return true;
}
