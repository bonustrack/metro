import type { IncomingMessage } from 'node:http';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ORG_SKILL_FILE_MAX, SKILL_MD } from '@metro-labs/core/skill-check';
import { ApiError } from '@metro-labs/http/api-error';
import { readBodyBytes } from '@metro-labs/http/api-http';
import { sealBytes } from '@metro-labs/connectors/secrets';
import type { Database } from '../db/client.js';
import { agentLoads, blobSizes, insertSkill, lockSkills, skillAgentIds, skillNamed, type SkillRecord } from '@metro-labs/connectors/db/skill-writes';
import { dropUnnamedBlobs, touchBlob } from '../db/skill-blobs.js';
import { openSkillBlob, revisionFiles } from '@metro-labs/connectors/db/skills';
import { deleteSkillRows, ownedAgents, setSkillAgentRows, skillOf } from '../db/skills.js';
import { filesInput, starterSkill } from './files.js';
import { admin, limitsOf, noSkill, readOnly, sealKey, type Caller, type SkillRow, type SkillsDeps } from './model.js';
import { foundSkill, skillView } from './read.js';
import { addBlobs, checked, checkLoads, commitRevision, draftOf, sha256Of, type FileInput, type Writer } from '@metro-labs/connectors/skill-save';

const AGENTS_MAX = 1000;

const writerOf = (deps: SkillsDeps, caller: Caller): Writer => ({ owner: caller.owner, by: caller.session.userId, now: deps.now(), limits: limitsOf(deps) });

const fieldOf = (body: unknown, key: string): unknown => (isRecord(body) ? body[key] : undefined);

function revisionOf(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new ApiError(`${what} must be a revision number.`, 400);
  return value;
}

async function lockedSkill(tx: Database, owner: string, id: string): Promise<SkillRecord> {
  await lockSkills(tx, owner);
  const skill = await skillOf(tx, owner, id);
  if (skill === null) throw noSkill();
  return skill;
}

export async function createSkill(deps: SkillsDeps, caller: Caller, body: unknown): Promise<{ skill: SkillRow }> {
  admin(caller);
  const key = sealKey(deps);
  const name = fieldOf(body, 'name');
  if (typeof name !== 'string') throw new ApiError('name must be text.', 400);
  const raw = fieldOf(body, 'files');
  const inputs: FileInput[] = raw === undefined ? [{ path: SKILL_MD, executable: null, bytes: starterSkill(name) }] : filesInput(raw);
  const draft = await draftOf(deps.db(), key, caller.owner, name, inputs);
  const writer = writerOf(deps, caller);
  const id = newId();
  await deps.db().transaction(async (tx) => {
    await lockSkills(tx, caller.owner);
    if ((await skillNamed(tx, caller.owner, name)) !== null) throw new ApiError(`A skill named ${name} already exists.`, 409);
    const row = { id, owner: caller.owner, name, description: draft.description, origin: 'page' as const, source: null, createdBy: caller.session.userId, createdAt: writer.now, updatedAt: writer.now };
    await insertSkill(tx, row);
    await commitRevision(tx, writer, { ...row, revision: 0 }, draft);
  });
  log.info({ owner: caller.owner, skill: id, by: caller.session.userId }, 'skills: a skill was created');
  return { skill: await skillView(deps.db(), caller.owner, id) };
}

export async function reviseSkill(deps: SkillsDeps, caller: Caller, rawId: string, body: unknown): Promise<{ skill: SkillRow }> {
  admin(caller);
  const key = sealKey(deps);
  const skill = await foundSkill(deps.db(), caller.owner, rawId);
  readOnly(skill.origin);
  const expected = revisionOf(fieldOf(body, 'revision'), 'revision');
  const stale = (): ApiError => new ApiError('This skill changed since you opened it. Reload it and make your change again.', 409);
  if (expected !== skill.revision) throw stale();
  const draft = await draftOf(deps.db(), key, caller.owner, skill.name, filesInput(fieldOf(body, 'files')), await revisionFiles(deps.db(), skill.id, skill.revision));
  const writer = writerOf(deps, caller);
  await deps.db().transaction(async (tx) => {
    const now = await lockedSkill(tx, caller.owner, skill.id);
    if (now.revision !== expected) throw stale();
    await commitRevision(tx, writer, now, draft);
  });
  return { skill: await skillView(deps.db(), caller.owner, skill.id) };
}

export async function restoreSkill(deps: SkillsDeps, caller: Caller, rawId: string, body: unknown): Promise<{ skill: SkillRow }> {
  admin(caller);
  const key = sealKey(deps);
  const skill = await foundSkill(deps.db(), caller.owner, rawId);
  readOnly(skill.origin);
  const files = await revisionFiles(deps.db(), skill.id, revisionOf(fieldOf(body, 'revision'), 'revision'));
  const root = files.find((file) => file.path === SKILL_MD);
  if (root === undefined) throw new ApiError('no such revision', 404);
  const { description } = checked(skill.name, files, await openSkillBlob(deps.db(), key, caller.owner, root.sha256));
  const writer = writerOf(deps, caller);
  await deps.db().transaction(async (tx) => {
    await commitRevision(tx, writer, await lockedSkill(tx, caller.owner, skill.id), { description, files, blobs: [] });
  });
  return { skill: await skillView(deps.db(), caller.owner, skill.id) };
}

export async function deleteSkill(deps: SkillsDeps, caller: Caller, rawId: string): Promise<{ ok: true }> {
  admin(caller);
  const skill = await foundSkill(deps.db(), caller.owner, rawId);
  readOnly(skill.origin);
  await deps.db().transaction(async (tx) => {
    await lockedSkill(tx, caller.owner, skill.id);
    await dropUnnamedBlobs(tx, caller.owner, await deleteSkillRows(tx, caller.owner, [skill.id]));
  });
  log.info({ owner: caller.owner, skill: skill.id, by: caller.session.userId }, 'skills: a skill was deleted');
  return { ok: true };
}

async function uploadBytes(req: IncomingMessage): Promise<Buffer> {
  try {
    return await readBodyBytes(req, ORG_SKILL_FILE_MAX);
  } catch (err) {
    if (err instanceof ApiError && err.status === 413) throw new ApiError(`A file holds ${String(ORG_SKILL_FILE_MAX / 1024 / 1024)} MiB at most.`, 413);
    throw err;
  }
}

export async function uploadFile(deps: SkillsDeps, caller: Caller, rawId: string, req: IncomingMessage): Promise<{ sha256: string; size: number }> {
  admin(caller);
  const key = sealKey(deps);
  const skill = await foundSkill(deps.db(), caller.owner, rawId);
  readOnly(skill.origin);
  const bytes = await uploadBytes(req);
  const sha256 = sha256Of(bytes);
  const writer = writerOf(deps, caller);
  const stored = (await blobSizes(deps.db(), caller.owner, [sha256])).has(sha256);
  const blob = stored ? null : { sha256, size: bytes.byteLength, body: sealBytes(key, caller.owner, sha256, bytes, 'skill') };
  await deps.db().transaction(async (tx) => {
    await lockedSkill(tx, caller.owner, skill.id);
    if (blob === null) await touchBlob(tx, caller.owner, sha256, writer.now);
    else await addBlobs(tx, writer, [blob]);
  });
  return { sha256, size: bytes.byteLength };
}

function agentIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > AGENTS_MAX) throw new ApiError('agents must be a list of agent ids.', 400);
  const ids = value.map((raw) => {
    const id = parseId(raw);
    if (id === null) throw new ApiError('agents must be a list of agent ids.', 400);
    return id;
  });
  return [...new Set(ids)].sort();
}

export async function setSkillAgents(deps: SkillsDeps, caller: Caller, rawId: string, body: unknown): Promise<{ agents: string[] }> {
  admin(caller);
  const skill = await foundSkill(deps.db(), caller.owner, rawId);
  const ids = agentIds(fieldOf(body, 'agents'));
  const owned = new Set((await ownedAgents(deps.db(), caller.owner, ids)).map((agent) => agent.id));
  const stranger = ids.find((id) => !owned.has(id));
  if (stranger !== undefined) throw new ApiError(`Agent ${stranger} is not an agent of this organization.`, 400);
  const writer = writerOf(deps, caller);
  await deps.db().transaction(async (tx) => {
    const now = await lockedSkill(tx, caller.owner, skill.id);
    const held = new Set((await skillAgentIds(tx, caller.owner, [now.id])).get(now.id) ?? []);
    const adding = ids.filter((id) => !held.has(id));
    const size = (await revisionFiles(tx, now.id, now.revision)).reduce((sum, file) => sum + file.size, 0);
    checkLoads(await agentLoads(tx, caller.owner, adding, now.id), adding, size, writer.limits, true);
    await setSkillAgentRows(tx, now.id, ids, caller.session.userId, writer.now);
  });
  return { agents: ids };
}
