import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { githubSource } from '@metro-labs/http/github-skills';
import { sealSecret } from '@metro-labs/connectors/secrets';
import type { Database } from '../db/client.js';
import { lockSkills } from '@metro-labs/connectors/db/skill-writes';
import { dropUnnamedBlobs } from '../db/skill-blobs.js';
import { changeSource, claimSource, deleteSourceRow, insertSource, listSourceRows, releaseSource, sourceOf, sourceSkillCounts, sourceSkillRows, type SourceRecord, type SourceStatus } from '../db/skill-sources.js';
import { deleteSkillRows } from '../db/skills.js';
import { accessOf, shownIds } from '../roles/access.js';
import { admin, sealKey, type Caller, type SkillsDeps } from './model.js';
import { sourceToken, SYNC_CLAIM_MS, syncSource } from './sync.js';

export const SOURCES_MAX = 10;

export interface SourceRow {
  id: string;
  repository: string;
  ref: string;
  folder: string;
  commit: string | null;
  status: SourceStatus;
  problem: string | null;
  syncedAt: number | null;
  skills: number;
}

const noSource = (): ApiError => new ApiError('no such skill source', 404);

const sourceRow = (row: SourceRecord, skills: number): SourceRow => ({
  id: row.id,
  repository: row.repository,
  ref: row.ref,
  folder: row.folder,
  commit: row.commit,
  status: row.status,
  problem: row.problem,
  syncedAt: row.syncedAt,
  skills,
});

async function sourceView(db: Database, owner: string, id: string): Promise<{ source: SourceRow }> {
  const row = await sourceOf(db, owner, id);
  if (row === null) throw noSource();
  return { source: sourceRow(row, (await sourceSkillCounts(db, [id])).get(id) ?? 0) };
}

async function claimed(deps: SkillsDeps, owner: string, rawId: string): Promise<SourceRecord> {
  const id = parseId(rawId);
  if (id === null) throw noSource();
  const row = await claimSource(deps.db(), owner, id, deps.now(), SYNC_CLAIM_MS);
  if (row !== null) return row;
  if ((await sourceOf(deps.db(), owner, id)) === null) throw noSource();
  throw new ApiError('This source is syncing already. Try again in a minute.', 409);
}

export async function listSources(deps: SkillsDeps, caller: Caller): Promise<{ sources: SourceRow[] }> {
  const rows = await listSourceRows(deps.db(), caller.owner);
  const access = await accessOf(deps.db(), caller.session);
  const counts = await sourceSkillCounts(deps.db(), rows.map((row) => row.id), shownIds(access, access.skills));
  return { sources: rows.map((row) => sourceRow(row, counts.get(row.id) ?? 0)) };
}

export async function addSource(deps: SkillsDeps, caller: Caller, body: unknown): Promise<{ source: SourceRow }> {
  admin(caller);
  const key = sealKey(deps);
  const input = githubSource(body);
  if ((await listSourceRows(deps.db(), caller.owner)).length >= SOURCES_MAX) throw new ApiError(`An organization keeps ${String(SOURCES_MAX)} GitHub sources at most.`, 409);
  const id = newId();
  const token = sealSecret(key, caller.owner, id, input.token, 'skill-source');
  await insertSource(deps.db(), { id, owner: caller.owner, repository: input.repository, ref: input.ref, folder: input.folder, token, createdBy: caller.session.userId, createdAt: deps.now() });
  log.info({ owner: caller.owner, source: id, by: caller.session.userId }, 'skills: a GitHub source was added');
  await syncSource(deps, await claimed(deps, caller.owner, id), true);
  return sourceView(deps.db(), caller.owner, id);
}

const given = (body: Record<string, unknown>, key: string, fallback: string): unknown => (body[key] === undefined ? fallback : body[key]);

export async function updateSource(deps: SkillsDeps, caller: Caller, rawId: string, body: unknown): Promise<{ source: SourceRow }> {
  admin(caller);
  const key = sealKey(deps);
  const fields = isRecord(body) ? body : {};
  const row = await claimed(deps, caller.owner, rawId);
  let changed: SourceRecord;
  try {
    const input = githubSource({ repository: row.repository, ref: given(fields, 'ref', row.ref), folder: given(fields, 'folder', row.folder), token: given(fields, 'token', sourceToken(key, row)) });
    const moved = input.ref !== row.ref || input.folder !== row.folder;
    const token = fields.token === undefined ? row.token : sealSecret(key, row.owner, row.id, input.token, 'skill-source');
    changed = { ...row, ref: input.ref, folder: input.folder, token, commit: moved ? null : row.commit };
    await changeSource(deps.db(), row.id, { ref: changed.ref, folder: changed.folder, token, commit: changed.commit });
  } catch (err) {
    await releaseSource(deps.db(), row.id);
    throw err;
  }
  await syncSource(deps, changed, true);
  return sourceView(deps.db(), caller.owner, row.id);
}

export async function syncSourceNow(deps: SkillsDeps, caller: Caller, rawId: string): Promise<{ source: SourceRow }> {
  admin(caller);
  sealKey(deps);
  const row = await claimed(deps, caller.owner, rawId);
  await syncSource(deps, row, true);
  return sourceView(deps.db(), caller.owner, row.id);
}

export async function removeSource(deps: SkillsDeps, caller: Caller, rawId: string): Promise<{ ok: true }> {
  admin(caller);
  const id = parseId(rawId);
  if (id === null) throw noSource();
  await deps.db().transaction(async (tx) => {
    await lockSkills(tx, caller.owner);
    if ((await sourceOf(tx, caller.owner, id)) === null) throw noSource();
    const shas = await deleteSkillRows(tx, caller.owner, (await sourceSkillRows(tx, id)).map((skill) => skill.id));
    await deleteSourceRow(tx, caller.owner, id);
    await dropUnnamedBlobs(tx, caller.owner, shas);
  });
  log.info({ owner: caller.owner, source: id, by: caller.session.userId }, 'skills: a GitHub source was removed');
  return { ok: true };
}
