import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withSkillName } from '@metro-labs/core/skill-check';
import { orgSkillsRoot, skillSetHash } from '@metro-labs/core/skill-source';
import type { AgentKey } from '../src/connectors/agent-key.ts';
import type { MetroApi } from '../src/connectors/metro-api.ts';
import { OrgSkills } from '../src/claude/org-skills.ts';
import type { SkillsImport } from '../src/claude/skills-import.ts';
import { enrolledKey, OWNER } from './org-models-fixture.ts';

export const text = (name: string, body = 'Do the task.'): string => `---\nname: ${name}\ndescription: The ${name} skill\n---\n${body}\n`;
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

interface OrgFile {
  bytes: Buffer;
  executable: boolean;
}

interface OrgSkill {
  description: string;
  revision: number;
  files: Map<string, OrgFile>;
}

type Reply = { status: number; body: unknown } | 'drop';

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export class FakeSkillsApi {
  readonly skills = new Map<string, OrgSkill>();
  readonly asked: { path: string; body: Record<string, unknown> }[] = [];
  fail: Reply | null = null;
  failImport = false;
  kept: Record<string, unknown> | null = null;
  sourceStatus = 'ok';
  sourceSkills: string[] = [];
  readonly api: MetroApi = { base: 'https://api.metro.box', fetch: (url, init) => this.fetch(url, init), now: () => Date.now() };

  add(name: string, body = 'Do the task.', script?: string): void {
    const files = new Map<string, OrgFile>([['SKILL.md', { bytes: Buffer.from(text(name, body)), executable: false }]]);
    if (script !== undefined) files.set('scripts/run.sh', { bytes: Buffer.from(script), executable: true });
    const before = this.skills.get(name);
    this.skills.set(name, { description: `The ${name} skill`, revision: (before?.revision ?? 0) + 1, files });
  }

  set(): string {
    return skillSetHash([...this.skills].map(([name, skill]) => ({ name, revision: skill.revision, files: [...skill.files].map(([path, file]) => ({ path, sha256: sha(file.bytes), executable: file.executable })) })));
  }

  private delivered(have: unknown): unknown {
    const set = this.set();
    if (have === set) return { same: true };
    const skills = [...this.skills].map(([name, skill]) => ({
      name,
      description: skill.description,
      revision: skill.revision,
      files: [...skill.files].map(([path, file]) => ({ path, sha256: sha(file.bytes), size: file.bytes.byteLength, executable: file.executable, base64: file.bytes.toString('base64') })),
    }));
    return { set, skills };
  }

  private give(raw: unknown): { name: string; as: string; id: string } {
    const skill = raw as { name: string; files: { path: string; base64: string; executable: boolean }[] };
    const files = new Map(skill.files.map((file) => [file.path, { bytes: Buffer.from(file.base64, 'base64'), executable: file.executable }]));
    const held = this.skills.get(skill.name);
    const same = held !== undefined && JSON.stringify([...held.files].map(([path, file]) => [path, sha(file.bytes)])) === JSON.stringify([...files].map(([path, file]) => [path, sha(file.bytes)]));
    const as = held === undefined || same ? skill.name : `${skill.name}-agent000001`;
    const root = files.get('SKILL.md');
    if (as !== skill.name && root !== undefined) files.set('SKILL.md', { ...root, bytes: Buffer.from(withSkillName(root.bytes.toString('utf8'), as)) });
    if (!same) this.skills.set(as, { description: `The ${skill.name} skill`, revision: 1, files });
    return { name: skill.name, as, id: `id${as}`.slice(0, 11).padEnd(11, 'x') };
  }

  private imported(body: Record<string, unknown>): Record<string, unknown> {
    if (this.kept !== null) return this.kept;
    const imported = (body.skills as unknown[]).map((skill) => this.give(skill));
    const source = body.source === null ? null : { id: 'source00001', status: this.sourceStatus, problem: this.sourceStatus === 'ok' ? null : 'GitHub could not provide the skills.' };
    if (source?.status === 'ok') for (const name of this.sourceSkills) this.add(name, 'From GitHub.');
    this.kept = { imported, refused: [], source };
    return this.kept;
  }

  private fetch(url: string, init: RequestInit): Promise<Response> {
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
    this.asked.push({ path, body });
    if (this.fail === 'drop') return Promise.reject(new Error('dropped'));
    if (this.fail !== null) return Promise.resolve(json(this.fail.status, this.fail.body));
    if (path === '/api/agents/skills') return Promise.resolve(json(200, this.delivered(body.have)));
    if (path === '/api/agents/skills/import') return this.failImport ? Promise.reject(new Error('dropped')) : Promise.resolve(json(200, this.imported(body)));
    return Promise.resolve(json(404, { error: 'not found' }));
  }
}

export interface Box {
  dir: string;
  agents: string;
  claude: string;
  home: string;
  root: string;
}

export function box(): Box {
  const dir = mkdtempSync(join(tmpdir(), 'metro-org-skills-'));
  const claude = join(dir, 'claude');
  return { dir, agents: join(dir, 'agents'), claude, home: join(dir, 'metro', 'skills'), root: orgSkillsRoot(claude) };
}

export const KEY: AgentKey = enrolledKey();

export function orgSkillsFor(b: Box, api: FakeSkillsApi, importer?: SkillsImport, key: AgentKey | null = KEY): OrgSkills {
  return new OrgSkills({ owner: () => OWNER, key: () => key, api: api.api, agents: b.agents, claude: b.claude, home: b.home, ...(importer === undefined ? {} : { importer }) });
}

export function runnerLoads(b: Box): { generation: string; shadowed: string[]; replaces: string[] } {
  const pending = JSON.parse(readFileSync(join(b.root, 'pending.json'), 'utf8')) as { id: string; skills: { name: string }[]; replaces?: string[] };
  const folder = join(b.claude, 'skills');
  const locals = existsSync(folder) ? readdirSync(folder) : [];
  const replaces = pending.replaces ?? [];
  const shadowed = pending.skills.map((skill) => skill.name).filter((name) => locals.includes(name) && !replaces.includes(name));
  writeFileSync(join(b.root, 'status.json'), JSON.stringify({ generation: pending.id, loading: null, appliedAt: new Date().toISOString(), problem: null, shadowed }));
  return { generation: pending.id, shadowed, replaces };
}

export function localSkill(b: Box, name: string, body = 'Do the task.', script?: string): void {
  mkdirSync(join(b.claude, 'skills', name, script === undefined ? '' : 'scripts'), { recursive: true });
  writeFileSync(join(b.claude, 'skills', name, 'SKILL.md'), text(name, body));
  if (script !== undefined) writeFileSync(join(b.claude, 'skills', name, 'scripts', 'run.sh'), script, { mode: 0o755 });
}
