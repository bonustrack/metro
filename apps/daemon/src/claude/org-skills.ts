import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { writeSecure } from '@metro-labs/core/secure-fs';
import { orgSkillsRoot, skillGeneration, type SkillGeneration } from '@metro-labs/core/skill-source';
import type { AgentKey } from '../connectors/agent-key.js';
import { agentCall, agentKeyMissing, type MetroApi } from '../connectors/metro-api.js';
import { deliveredSet, emptySet, offerSet, pruneReleases, runnerStatus, stageRelease, type RunnerStatus, type SetSkill, type StagedSet } from './org-skills-release.js';

const SET_PATH = '/api/agents/skills';
const SYNC_MS = 60_000;
const PAGE_SYNC_MS = 5_000;
const ANSWER_MAX = 64 * 1024 * 1024;
const TIMEOUT_MS = 120_000;

export interface OrgSkillsState {
  set: SkillGeneration | null;
  checkedAt: number | null;
  loaded: RunnerStatus | null;
}

export interface SkillsImporter {
  replacing(): string[];
  answer(): unknown;
  step(state: OrgSkillsState, key: AgentKey): Promise<boolean>;
}

export interface OrgSkillsDeps {
  owner: () => string | null;
  key: () => AgentKey | null;
  api: MetroApi;
  agents: string;
  claude: string;
  home: string;
  importer?: SkillsImporter;
}

const marked = (skills: SetSkill[], shadowed: readonly string[]): (SetSkill & { shadowed: boolean })[] => skills.map((skill) => ({ ...skill, shadowed: shadowed.includes(skill.name) }));

function loadedOf(status: RunnerStatus | null, set: string | null): { appliedAt: string | null; shadowed: string[]; problem: string | null } {
  const current = status !== null && status.generation === set;
  return { appliedAt: current ? status.appliedAt : null, shadowed: current ? status.shadowed : [], problem: status?.problem ?? null };
}

export interface OrgSkillsView {
  set: string | null;
  skills: (SetSkill & { shadowed: boolean })[];
  loadedAt: string | null;
  problem: string | null;
  imported: unknown;
}

interface Kept {
  generation: SkillGeneration;
  skills: SetSkill[];
  previous: string | null;
}

function setSkills(raw: unknown): SetSkill[] {
  if (!Array.isArray(raw)) throw new Error('shape');
  return raw.map((skill: unknown) => {
    if (!isRecord(skill) || typeof skill.name !== 'string' || typeof skill.description !== 'string' || typeof skill.revision !== 'number') throw new Error('shape');
    return { name: skill.name, description: skill.description, revision: skill.revision };
  });
}

function readKept(path: string): Kept | null {
  if (!existsSync(path)) return null;
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!isRecord(raw) || (raw.previous !== null && typeof raw.previous !== 'string')) throw new Error('shape');
    const generation = skillGeneration(raw.generation);
    if (generation.release === undefined) throw new Error('shape');
    return { generation, skills: setSkills(raw.skills), previous: raw.previous };
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'org-skills: the saved skill set is unreadable, so the whole set is read again');
    return null;
  }
}

export class OrgSkills {
  private kept: Kept | null;
  private error: string | null = null;
  private checkedAt: number | null = null;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private trailing: ReturnType<typeof setTimeout> | null = null;
  private pageAt = Number.NEGATIVE_INFINITY;
  private readonly path: string;
  readonly root: string;

  constructor(private readonly deps: OrgSkillsDeps) {
    this.path = join(deps.agents, 'org-skills.json');
    this.root = orgSkillsRoot(deps.claude);
    this.kept = readKept(this.path);
  }

  state(): OrgSkillsState {
    return { set: this.kept?.generation ?? null, checkedAt: this.checkedAt, loaded: runnerStatus(this.root) };
  }

  view(): OrgSkillsView {
    const set = this.kept?.generation.id ?? null;
    const loaded = loadedOf(runnerStatus(this.root), set);
    return { set, skills: marked(this.kept?.skills ?? [], loaded.shadowed), loadedAt: loaded.appliedAt, problem: this.error ?? loaded.problem, imported: this.imported() };
  }

  private imported(): unknown {
    return this.deps.importer?.answer() ?? null;
  }

  sync(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  requested(): Promise<void> {
    const now = this.deps.api.now();
    const wait = this.pageAt + PAGE_SYNC_MS - now;
    if (wait <= 0) {
      this.pageAt = now;
      return this.sync();
    }
    this.trailing ??= this.later(wait);
    return this.running ?? Promise.resolve();
  }

  start(everyMs = SYNC_MS): void {
    if (this.timer !== null) return;
    const tick = (): void => {
      this.sync().catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'org-skills: the skill set could not be read');
      });
    };
    tick();
    this.timer = setInterval(tick, everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    if (this.trailing !== null) clearTimeout(this.trailing);
    this.timer = null;
    this.trailing = null;
  }

  private later(wait: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.trailing = null;
      this.requested().catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'org-skills: the skill set could not be read');
      });
    }, wait);
    timer.unref();
    return timer;
  }

  private enrolledKey(): AgentKey | null {
    try {
      const key = this.deps.key();
      const owner = this.deps.owner();
      return key !== null && owner !== null && key.enrollment?.organization === owner ? key : null;
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'org-skills: the agent key could not be read');
      return null;
    }
  }

  private async run(): Promise<void> {
    const key = this.enrolledKey();
    if (key !== null && (await this.fetch(key))) await this.stepImport(key);
    this.settle();
  }

  private held(): string | null {
    const release = this.kept?.generation.release;
    return release !== undefined && existsSync(release) ? (this.kept?.generation.id ?? null) : null;
  }

  private async fetch(key: AgentKey): Promise<boolean> {
    const started = this.deps.api.now();
    try {
      const answer = await agentCall(this.deps.api, key, SET_PATH, { have: this.held() }, { answerMax: ANSWER_MAX, timeoutMs: TIMEOUT_MS });
      if (answer.same !== true) this.adopt(deliveredSet(answer, this.deps.home, new Date(started)));
      if (this.error !== null) log.info('org-skills: the skill set is read from api.metro.box again');
      this.error = null;
      this.checkedAt = started;
      return true;
    } catch (err) {
      const message = errMsg(err);
      if (this.error !== message) log.warn({ err: message, cleared: agentKeyMissing(err) }, 'org-skills: api.metro.box did not deliver the skill set');
      this.error = message;
      if (agentKeyMissing(err)) this.adoptQuietly(emptySet(this.deps.home, new Date(started)));
      return false;
    }
  }

  private async stepImport(key: AgentKey): Promise<void> {
    const importer = this.deps.importer;
    if (importer === undefined) return;
    try {
      if (await importer.step(this.state(), key)) await this.fetch(key);
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'skills-import: the move of this box skills did not finish, it is tried again in a minute');
    }
  }

  private adopt(staged: StagedSet): void {
    stageRelease(this.deps.home, staged);
    const before = this.kept;
    const previous = before === null || before.generation.id === staged.generation.id ? (before?.previous ?? null) : before.generation.id;
    this.kept = { generation: staged.generation, skills: staged.skills, previous };
    writeSecure(this.path, JSON.stringify({ version: 1, ...this.kept }));
    if (before?.generation.id !== staged.generation.id) log.info({ set: staged.generation.id, skills: staged.skills.length }, 'org-skills: a new skill set is ready for the agent');
  }

  private adoptQuietly(staged: StagedSet): void {
    try {
      this.adopt(staged);
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'org-skills: the empty skill set could not be staged');
    }
  }

  private settle(): void {
    const kept = this.kept;
    if (kept === null) return;
    try {
      offerSet(this.root, kept.generation, this.deps.importer?.replacing() ?? []);
      if (runnerStatus(this.root)?.generation !== kept.generation.id) return;
      const removed = pruneReleases(this.deps.home, new Set([kept.generation.id, ...(kept.previous === null ? [] : [kept.previous])]));
      if (removed.length > 0) log.info({ removed: removed.length }, 'org-skills: old skill releases were removed');
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'org-skills: the skill set could not be offered to the agent session');
    }
  }
}

let shared: OrgSkills | null = null;

export const orgSkills = (): OrgSkills | null => shared;

export function startOrgSkills(deps: OrgSkillsDeps, everyMs = SYNC_MS): OrgSkills {
  shared?.stop();
  shared = new OrgSkills(deps);
  shared.start(everyMs);
  log.info('org-skills: the skills come from the organization on api.metro.box once the agent is enrolled');
  return shared;
}

export function stopOrgSkills(): void {
  shared?.stop();
}
