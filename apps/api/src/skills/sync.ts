import { newId } from '@metro-labs/core/ids';
import { log } from '@metro-labs/core/log';
import { ORG_SKILL_FILE_MAX } from '@metro-labs/core/skill-check';
import { SKILL_TOTAL_MAX } from '@metro-labs/core/skill-source';
import { ApiError } from '@metro-labs/http/api-error';
import { GitHubFailure, GitHubReader, type GitHubSnapshot } from '@metro-labs/http/github-skills';
import { failureText } from '@metro-labs/connectors/db/errors';
import { openSecret } from '@metro-labs/connectors/secrets';
import type { Database } from '../db/client.js';
import { dropUnnamedBlobs } from '../db/skill-blobs.js';
import { insertSkill, lockSkills, skillNamed, type SkillRecord } from '@metro-labs/connectors/db/skill-writes';
import { finishSource, sourceSkillRows, type SourceRecord } from '../db/skill-sources.js';
import { revisionFiles } from '@metro-labs/connectors/db/skills';
import { deleteSkillRows, dropRevisions } from '../db/skills.js';
import { limitsOf, sealKey, type SkillsDeps } from './model.js';
import { commitRevision, draftOf, sameFiles, type Draft, type FileInput, type Writer } from '@metro-labs/connectors/skill-save';

export const SYNC_EVERY_MS = 10 * 60_000;
export const SYNC_CLAIM_MS = 5 * 60_000;
const READ_TIMEOUT_MS = 90_000;
const PROBLEM_MAX = 1000;
const SAVE_FAILED = 'The skills could not be saved. The skills synced before are kept.';

export function sourceToken(key: Buffer, row: Pick<SourceRecord, 'owner' | 'id' | 'token'>): string {
  const token = openSecret(key, row.owner, row.id, row.token, 'skill-source');
  if (typeof token !== 'string') throw new Error('a skill source token is not text');
  return token;
}

function skillGroups(snapshot: GitHubSnapshot): Map<string, FileInput[]> {
  const groups = new Map<string, FileInput[]>();
  const executables = new Set(snapshot.executables ?? []);
  for (const [path, bytes] of snapshot.files) {
    const slash = path.indexOf('/');
    const name = path.slice(0, slash);
    groups.set(name, [...(groups.get(name) ?? []), { path: path.slice(slash + 1), executable: executables.has(path), bytes }]);
  }
  return groups;
}

const problemText = (problems: readonly string[]): string | null => {
  if (problems.length === 0) return null;
  const text = `Some skills were not synced: ${problems.join('; ')}`;
  return text.length > PROBLEM_MAX ? `${text.slice(0, PROBLEM_MAX - 1)}…` : text;
};

async function replaceRevision(tx: Database, writer: Writer, held: SkillRecord, draft: Draft): Promise<void> {
  const same = sameFiles(await revisionFiles(tx, held.id, held.revision), draft.files);
  const reused = new Set(draft.files.map((file) => file.sha256));
  const old = await dropRevisions(tx, held.id, same ? held.revision : null);
  await dropUnnamedBlobs(tx, held.owner, old.filter((sha256) => !reused.has(sha256)));
  if (!same) await commitRevision(tx, writer, held, draft);
}

async function applySkill(tx: Database, writer: Writer, row: SourceRecord, name: string, draft: Draft): Promise<void> {
  const held = await skillNamed(tx, row.owner, name);
  if (held !== null && held.source !== row.id) throw new ApiError('another skill of the organization already has this name', 409);
  if (held !== null) {
    await replaceRevision(tx, writer, held, draft);
    return;
  }
  const skill = { id: newId(), owner: row.owner, name, description: draft.description, origin: 'github' as const, source: row.id, createdBy: row.createdBy, createdAt: writer.now, updatedAt: writer.now };
  await insertSkill(tx, skill);
  await commitRevision(tx, writer, { ...skill, revision: 0 }, draft);
}

async function drafts(deps: SkillsDeps, key: Buffer, owner: string, groups: Map<string, FileInput[]>, problems: string[]): Promise<Map<string, Draft>> {
  const ready = new Map<string, Draft>();
  for (const [name, inputs] of groups) {
    try {
      ready.set(name, await draftOf(deps.db(), key, owner, name, inputs));
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      problems.push(`${name} (${err.message})`);
    }
  }
  return ready;
}

async function apply(deps: SkillsDeps, key: Buffer, row: SourceRecord, snapshot: GitHubSnapshot): Promise<string | null> {
  const problems: string[] = [];
  const groups = skillGroups(snapshot);
  const ready = await drafts(deps, key, row.owner, groups, problems);
  const writer: Writer = { owner: row.owner, by: null, now: deps.now(), limits: limitsOf(deps) };
  await deps.db().transaction(async (tx) => {
    await lockSkills(tx, row.owner);
    for (const [name, draft] of ready) {
      try {
        await tx.transaction((step) => applySkill(step, writer, row, name, draft));
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        problems.push(`${name} (${err.message})`);
      }
    }
    const gone = (await sourceSkillRows(tx, row.id)).filter((skill) => !groups.has(skill.name)).map((skill) => skill.id);
    await dropUnnamedBlobs(tx, row.owner, await deleteSkillRows(tx, row.owner, gone));
  });
  return problemText(problems);
}

async function read(deps: SkillsDeps, key: Buffer, row: SourceRecord, force: boolean): Promise<GitHubSnapshot | null> {
  const reader = new GitHubReader({ repository: row.repository, ref: row.ref, folder: row.folder }, sourceToken(key, row), deps.fetch, { file: ORG_SKILL_FILE_MAX, total: SKILL_TOTAL_MAX, timeoutMs: READ_TIMEOUT_MS });
  return reader.snapshot(row.repositoryId, force ? null : row.commit, null);
}

async function failed(deps: SkillsDeps, row: SourceRecord, err: unknown): Promise<void> {
  const now = deps.now();
  const failure = err instanceof GitHubFailure ? err : null;
  log.warn({ owner: row.owner, source: row.id, err: failure?.message ?? failureText(err) }, 'skills: a GitHub source did not sync');
  await finishSource(deps.db(), row.id, { status: 'error', problem: failure?.message ?? SAVE_FAILED, syncedAt: now, nextAt: Math.max(now + SYNC_EVERY_MS, failure?.retryAt ?? 0) });
}

export async function syncSource(deps: SkillsDeps, row: SourceRecord, force: boolean): Promise<void> {
  const key = sealKey(deps);
  try {
    const snapshot = await read(deps, key, row, force);
    const now = deps.now();
    if (snapshot === null) {
      await finishSource(deps.db(), row.id, { status: 'ok', problem: row.status === 'ok' ? row.problem : null, syncedAt: now, nextAt: now + SYNC_EVERY_MS });
      return;
    }
    const problem = await apply(deps, key, row, snapshot);
    await finishSource(deps.db(), row.id, { status: 'ok', problem, syncedAt: now, nextAt: now + SYNC_EVERY_MS, commit: snapshot.commit, repositoryId: snapshot.repositoryId });
    log.info({ owner: row.owner, source: row.id, commit: snapshot.commit, skipped: problem !== null }, 'skills: a GitHub source synced');
  } catch (err) {
    await failed(deps, row, err);
  }
}
