import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { writeSecure } from '@metro-labs/core/secure-fs';
import { removeHome } from '../agent-user/home-fs.js';
import type { AgentKey } from '../connectors/agent-key.js';
import { agentCall, type MetroApi } from '../connectors/metro-api.js';
import type { GitHubSkills } from './github-skills.js';
import { localSkills, matchesSet, readLocalSkill, skillsFolder, type LocalSkill } from './local-skills.js';
import type { OrgSkillsState, SkillsImporter } from './org-skills.js';

const IMPORT_PATH = '/api/agents/skills/import';
const MARKER = 'skills-imported.json';
const ANSWER_MAX = 1024 * 1024;
const TIMEOUT_MS = 180_000;

interface Imported {
  name: string;
  as: string;
  id: string;
}

interface Refused {
  name: string;
  reason: string;
}

interface ImportAnswer {
  imported: Imported[];
  refused: Refused[];
  source: { id: string | null; status: string; problem: string | null } | null;
}

interface SourceRef {
  repository: string;
  ref: string;
  folder: string;
}

interface Marker {
  version: 1;
  answer: ImportAnswer;
  answeredAt: number;
  pending: { name: string; as: string }[];
  source: SourceRef | null;
}

export interface SkillsImportDeps {
  agents: string;
  claude: string;
  api: MetroApi;
  github: Pick<GitHubSkills, 'configured' | 'remove' | 'unloaded' | 'drop'>;
}

const text = (value: unknown): value is string => typeof value === 'string';

function listOf<T>(raw: unknown, item: (value: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(raw)) throw new Error('shape');
  return raw.map((value: unknown) => {
    const parsed = isRecord(value) ? item(value) : null;
    if (parsed === null) throw new Error('shape');
    return parsed;
  });
}

const importedOf = (value: Record<string, unknown>): Imported | null => (text(value.name) && text(value.as) && text(value.id) ? { name: value.name, as: value.as, id: value.id } : null);
const refusedOf = (value: Record<string, unknown>): Refused | null => (text(value.name) && text(value.reason) ? { name: value.name, reason: value.reason } : null);
const sourceRefOf = (value: Record<string, unknown>): SourceRef | null => (text(value.repository) && text(value.ref) && text(value.folder) ? { repository: value.repository, ref: value.ref, folder: value.folder } : null);
const pendingOf = (value: Record<string, unknown>): Marker['pending'][number] | null => (text(value.name) && text(value.as) ? { name: value.name, as: value.as } : null);

const nullableText = (value: unknown): string | null | undefined => (value === null ? null : text(value) ? value : undefined);

function sourceAnswerOf(raw: unknown): ImportAnswer['source'] {
  if (raw === null) return null;
  const id = isRecord(raw) ? nullableText(raw.id) : undefined;
  const problem = isRecord(raw) ? nullableText(raw.problem) : undefined;
  if (!isRecord(raw) || !text(raw.status) || id === undefined || problem === undefined) throw new Error('api.metro.box sent an import answer Metro cannot read.');
  return { id, status: raw.status, problem };
}

function answerOf(raw: unknown): ImportAnswer {
  if (!isRecord(raw)) throw new Error('api.metro.box sent an import answer Metro cannot read.');
  return { imported: listOf(raw.imported, importedOf), refused: listOf(raw.refused, refusedOf), source: sourceAnswerOf(raw.source) };
}

function readMarker(path: string): Marker | null {
  if (!existsSync(path)) return null;
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isRecord(raw) || raw.version !== 1 || typeof raw.answeredAt !== 'number') throw new Error('shape');
  const source = raw.source === null ? null : isRecord(raw.source) ? sourceRefOf(raw.source) : null;
  if (raw.source !== null && source === null) throw new Error('shape');
  return { version: 1, answer: answerOf(raw.answer), answeredAt: raw.answeredAt, pending: listOf(raw.pending, pendingOf), source };
}

const wire = (skill: LocalSkill): object => ({ name: skill.name, files: skill.files.map((file) => ({ path: file.path, base64: file.bytes.toString('base64'), executable: file.executable })) });

const sameSource = (a: SourceRef | null, b: SourceRef | null): boolean => a !== null && b !== null && a.repository === b.repository && a.ref === b.ref && a.folder === b.folder;

export class SkillsImport implements SkillsImporter {
  private readonly path: string;
  private marker: Marker | null = null;
  private unreadable = false;

  constructor(private readonly deps: SkillsImportDeps) {
    this.path = join(deps.agents, MARKER);
    try {
      this.marker = readMarker(this.path);
    } catch (err) {
      this.unreadable = true;
      log.warn({ err: errMsg(err) }, 'skills-import: skills-imported.json is unreadable, so this box neither imports nor removes skills until it is fixed');
    }
  }

  answer(): unknown {
    return this.marker?.answer ?? null;
  }

  replacing(): string[] {
    return this.marker?.pending.map((entry) => entry.as) ?? [];
  }

  async step(state: OrgSkillsState, key: AgentKey): Promise<boolean> {
    if (this.unreadable) return false;
    if (this.marker === null) {
      if ((state.loaded?.generation ?? null) === null) return false;
      await this.send(key);
      return true;
    }
    if (!this.ready(state, this.marker)) return false;
    this.settle(state, this.marker);
    await this.dropSource();
    return false;
  }

  private save(marker: Marker): void {
    writeSecure(this.path, JSON.stringify(marker));
    this.marker = marker;
  }

  private readableSource(): (SourceRef & { token: string }) | null {
    try {
      return this.deps.github.configured();
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'skills-import: the box GitHub source is unreadable, so it is not moved');
      return null;
    }
  }

  private async send(key: AgentKey): Promise<void> {
    const { skills, refused } = localSkills(this.deps.claude);
    const configured = this.readableSource();
    const source = configured === null ? null : { repository: configured.repository, ref: configured.ref, folder: configured.folder, token: configured.token };
    const answer = answerOf(await agentCall(this.deps.api, key, IMPORT_PATH, { skills: skills.map(wire), source }, { answerMax: ANSWER_MAX, timeoutMs: TIMEOUT_MS }));
    const sent = new Set(skills.map((skill) => skill.name));
    const moved = source !== null && answer.source?.status === 'ok' ? { repository: source.repository, ref: source.ref, folder: source.folder } : null;
    this.save({
      version: 1,
      answer: { ...answer, refused: [...answer.refused, ...refused] },
      answeredAt: this.deps.api.now(),
      pending: answer.imported.filter((row) => sent.has(row.name)).map(({ name, as }) => ({ name, as })),
      source: moved,
    });
    log.info({ imported: answer.imported.length, refused: answer.refused.length + refused.length, source: answer.source?.status ?? null }, 'skills-import: the skills of this box were saved in the organization');
  }

  private ready(state: OrgSkillsState, marker: Marker): boolean {
    return state.set !== null && state.loaded?.generation === state.set.id && state.checkedAt !== null && state.checkedAt >= marker.answeredAt;
  }

  private settleOne(state: OrgSkillsState, entry: Marker['pending'][number]): boolean {
    const set = state.set;
    if (set === null || !set.skills.some((skill) => skill.name === entry.as) || state.loaded?.shadowed.includes(entry.as) !== false) return false;
    const local = readLocalSkill(this.deps.claude, entry.name);
    if (local !== null && matchesSet(local, entry.as, set)) {
      removeHome(join(skillsFolder(this.deps.claude), entry.name), true);
      log.info({ skill: entry.name, as: entry.as }, 'skills-import: a skill moved to the organization, so its box copy was removed');
    } else if (local !== null) log.warn({ skill: entry.name, as: entry.as }, 'skills-import: a box skill changed after it was moved, so its folder is kept');
    return true;
  }

  private settle(state: OrgSkillsState, marker: Marker): void {
    const left = marker.pending.filter((entry) => {
      try {
        return !this.settleOne(state, entry);
      } catch (err) {
        log.warn({ skill: entry.name, err: errMsg(err) }, 'skills-import: a moved skill folder could not be checked, it is tried again later');
        return true;
      }
    });
    if (left.length !== marker.pending.length) this.save({ ...marker, pending: left });
  }

  private async dropSource(): Promise<void> {
    const marker = this.marker;
    if (marker?.source === undefined || marker.source === null) return;
    const configured = this.deps.github.configured();
    if (sameSource(configured, marker.source)) {
      await this.deps.github.remove();
      return;
    }
    if (configured === null && !this.deps.github.unloaded()) return;
    if (configured === null) {
      this.deps.github.drop();
      log.info('skills-import: the box GitHub source moved to the organization, so it was removed from the box');
    } else log.warn('skills-import: the box has another GitHub source now, so it is kept');
    this.save({ ...marker, source: null });
  }
}
