import { readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { writeSecure } from '@metro-labs/core/secure-fs';
import { isRecord } from '@metro-labs/core/is-record';
import { SKILL_MANIFEST_MAX, type SkillActivation, type SkillGeneration } from '@metro-labs/core/skill-source';
import { currentSkills, linkShows, localSkillNames, pendingSkills, prepareSkillsRoot, projectionKey, projectSkills, pruneSkills, switchSkills, type LocalAliases } from './skills-files.js';

export interface SkillHooks {
  safe(): boolean;
  reload(): Promise<unknown>;
  wake(): void;
}
const INITIAL: SkillActivation = { generation: null, loading: null, appliedAt: null, problem: null, shadowed: [] };
const RETRY_MS = 60_000;
const RETRY_MAX_MS = 30 * 60_000;
const KEPT = 'The skills could not be reloaded. The previous skills are kept, and Metro tries again in a few minutes.';
const UNREADABLE = 'The managed skills files are unreadable. The loaded skills are kept.';

function savedStatus(root: string): unknown {
  const path = join(root, 'status.json');
  try {
    if (lstatSync(path).size > SKILL_MANIFEST_MAX) throw new Error('Invalid skills status.');
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (err) { if (isRecord(err) && err.code === 'ENOENT') return null; throw err; }
}

function repairInterrupted(root: string, raw: unknown): void {
  if (!isRecord(raw) || typeof raw.loading !== 'string') return;
  if (raw.rollback !== null && typeof raw.rollback !== 'string') throw new Error('Missing skills rollback target.');
  switchSkills(root, raw.rollback);
}

function previousStatus(root: string): SkillActivation {
  const raw = savedStatus(root);
  repairInterrupted(root, raw);
  const id = currentSkills(root)?.split('/')[2];
  if (id === undefined) return { ...INITIAL };
  if (!isRecord(raw) || raw.generation !== id || typeof raw.appliedAt !== 'string' || !Array.isArray(raw.shadowed)) throw new Error('Skills activation was interrupted.');
  return { generation: id, appliedAt: raw.appliedAt, loading: null, problem: null, shadowed: raw.shadowed.filter((name): name is string => typeof name === 'string').slice(0, 64) };
}

async function reload(hooks: SkillHooks, timeout: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([hooks.reload(), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { reject(new Error('Skill reload timed out.')); }, timeout);
    })]);
  } finally { clearTimeout(timer); }
}

export class SkillsRefresh {
  private hooks: SkillHooks | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly aliases: LocalAliases = new Map();
  private key: string | null = null;
  private failed: string | null = null;
  private failures = 0;
  private retryAt = 0;
  private stale = false;
  private closed = false;
  private prunedAt = 0;
  private status: SkillActivation;
  busy = false;

  constructor(readonly root: string, private readonly claude: string, private readonly timeout = 20_000) {
    prepareSkillsRoot(root);
    this.status = previousStatus(root);
    this.save();
  }

  start(hooks: SkillHooks): void {
    this.hooks = hooks;
    this.check();
    this.timer = setInterval(() => { this.check(); }, 1000);
    this.timer.unref();
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  check(): void {
    if (this.closed || this.busy || this.hooks === null || !this.hooks.safe()) return;
    try {
      const generation = pendingSkills(this.root);
      if (generation === null) return;
      const locals = generation.skills.length === 0 ? [] : localSkillNames(this.claude, this.aliases);
      const key = projectionKey(generation, locals);
      if (this.unchanged(key)) return;
      this.busy = true;
      this.apply(generation, locals, key, this.hooks).catch((err: unknown) => { this.lost(err); });
    } catch (err) {
      if (this.status.problem !== UNREADABLE) log.warn({ err: errMsg(err) }, 'sdk-runner: the managed skills files are unreadable, the loaded skills are kept');
      this.status.problem = UNREADABLE;
      this.trySave();
    }
  }

  private unchanged(key: string): boolean {
    const waiting = key === this.failed && Date.now() < this.retryAt;
    if (key !== this.key && !waiting) return false;
    if (Date.now() - this.prunedAt > 60_000) {
      const active = currentSkills(this.root)?.split('/')[2] ?? '';
      try { pruneSkills(this.root, new Set([active])); } catch { log.warn('sdk-runner: old managed skills could not be removed'); }
      this.prunedAt = Date.now();
    }
    return true;
  }

  private save(): void { writeSecure(join(this.root, 'status.json'), JSON.stringify(this.status)); }

  private trySave(): void {
    try { this.save(); } catch (err) { log.error({ err: errMsg(err) }, 'sdk-runner: the skills state could not be saved'); }
  }

  private retry(): void {
    this.failures += 1;
    this.retryAt = Date.now() + Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (this.failures - 1));
    this.status.problem = KEPT;
    this.trySave();
    this.busy = false;
  }

  private lost(err: unknown): void {
    log.error({ err: errMsg(err) }, 'sdk-runner: the managed skills could not be put back, input goes on and the load is tried again');
    this.stale = true;
    this.retry();
  }

  private recover(before: string | null, previous: SkillActivation, err: unknown, switched: boolean): void {
    log.warn({ err: errMsg(err) }, 'sdk-runner: the skills could not be reloaded, the previous ones are kept and input goes on');
    this.key = null;
    if (switched) {
      this.stale = true;
      switchSkills(this.root, before);
    }
    this.status = { ...previous, loading: null };
    this.retry();
  }

  private reloading(before: string | null, target: string, shown: boolean): boolean {
    return this.stale || (target !== before && (shown || linkShows(this.root, before)));
  }

  private async apply(generation: SkillGeneration, locals: string[], key: string, hooks: SkillHooks): Promise<void> {
    const before = currentSkills(this.root);
    const previous = { ...this.status };
    let switched = false;
    try {
      this.status = { ...previous, loading: generation.id, rollback: before, problem: null };
      this.save();
      const projection = projectSkills(this.root, generation, locals);
      const reloading = this.reloading(before, projection.target, generation.skills.length > projection.shadowed.length);
      switchSkills(this.root, projection.target);
      switched = true;
      if (reloading) await reload(hooks, this.timeout);
      if (this.closed) return;
      this.applied(generation, key, projection.shadowed, before);
    } catch (err) {
      if (this.closed) return;
      this.failed = key;
      this.recover(before, previous, err, switched);
    }
    hooks.wake();
  }

  private applied(generation: SkillGeneration, key: string, shadowed: string[], before: string | null): void {
    this.key = key;
    this.failed = null;
    this.failures = 0;
    this.stale = false;
    this.status = { generation: generation.id, loading: null, appliedAt: new Date().toISOString(), problem: null, shadowed };
    this.save();
    this.busy = false;
    const keep = new Set([generation.id]);
    if (before !== null && generation.source !== null) keep.add(before.split('/')[2] ?? '');
    try { pruneSkills(this.root, keep); } catch { log.warn('sdk-runner: old managed skills could not be removed'); }
  }
}
