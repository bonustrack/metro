import { newId } from '@metro-labs/core/ids';
import { checkSkillName, SkillCheckError } from '@metro-labs/core/skill-check';
import { ApiError } from '@metro-labs/http/api-error';
import { SKILL_SAVE_TOOL, type SkillSaveFile, type SkillSaveRequest } from '@metro-labs/http/mcp-server-protocol';
import type { Database } from '@metro-labs/connectors/db/database';
import { agentLoads, giveSkill, insertSkill, lockSkills, skillAgentIds, skillNamed, type SkillRecord } from '@metro-labs/connectors/db/skill-writes';
import { revisionFiles, type FileRow } from '@metro-labs/connectors/db/skills';
import { checkLoads, commitRevision, draftOf, type FileInput, type SkillLimits, type Writer } from '@metro-labs/connectors/skill-save';

export interface SkillSaver {
  owner: string;
  agent: string;
}

export interface SavedSkill {
  name: string;
  revision: number;
  created: boolean;
  changed: boolean;
  files: FileRow[];
}

export interface Saving {
  db: Database;
  key: Buffer;
  limits: SkillLimits;
  who: SkillSaver;
  now: number;
}

const refused = (text: string): ApiError => new ApiError(`${text} Save yours under another name.`, 409);

const raced = (name: string): ApiError => new ApiError(`The skill ${name} changed while this save ran. Call ${SKILL_SAVE_TOOL} again.`, 409);

function checkedName(name: string): void {
  try {
    checkSkillName(name);
  } catch (err) {
    if (err instanceof SkillCheckError) throw new ApiError(err.message, err.status);
    throw err;
  }
}

function notOwn(skill: SkillRecord, who: SkillSaver): ApiError | null {
  if (skill.origin === 'github') return refused(`The skill ${skill.name} comes from a GitHub source, so it changes only in its repository.`);
  if (skill.origin !== 'import') return refused(`The skill ${skill.name} was made by a person on metro.box, so only an admin can change it, on the Skills page.`);
  return skill.createdBy === who.agent ? null : refused(`The skill ${skill.name} belongs to another agent of this organization, so this agent cannot change it.`);
}

async function ownSkill(db: Database, who: SkillSaver, name: string): Promise<SkillRecord | null> {
  const skill = await skillNamed(db, who.owner, name);
  if (skill === null) return null;
  const refusal = notOwn(skill, who);
  if (refusal !== null) throw refusal;
  const holders = (await skillAgentIds(db, who.owner, [skill.id])).get(skill.id) ?? [];
  if (!holders.includes(who.agent)) throw refused(`An admin took the skill ${name} away from this agent, so it can no longer change it; an admin can give it back on metro.box.`);
  return skill;
}

const writerOf = (s: Saving): Writer => ({ owner: s.who.owner, by: null, now: s.now, limits: s.limits });

const textInput = (file: SkillSaveFile, executable: boolean | null): FileInput => ({ path: file.path, executable, bytes: Buffer.from(file.text, 'utf8') });

const sizeOf = (files: readonly FileRow[]): number => files.reduce((sum, file) => sum + file.size, 0);

async function createSkill(s: Saving, request: SkillSaveRequest): Promise<SavedSkill> {
  if (request.files.length === 0) throw new ApiError(`This organization has no skill named ${request.name} yet. To make it, give its files, SKILL.md included.`, 404);
  const draft = await draftOf(s.db, s.key, s.who.owner, request.name, request.files.map((file) => textInput(file, null)));
  const row = { id: newId(), owner: s.who.owner, name: request.name, description: draft.description, origin: 'import' as const, source: null, createdBy: s.who.agent, createdAt: s.now, updatedAt: s.now };
  await s.db.transaction(async (tx) => {
    await lockSkills(tx, s.who.owner);
    if ((await skillNamed(tx, s.who.owner, request.name)) !== null) throw raced(request.name);
    checkLoads(await agentLoads(tx, s.who.owner, [s.who.agent], row.id), [s.who.agent], sizeOf(draft.files), s.limits, true);
    await insertSkill(tx, row);
    await commitRevision(tx, writerOf(s), { ...row, revision: 0 }, draft);
    await giveSkill(tx, row.id, s.who.agent, s.who.agent, s.now);
  });
  return { name: request.name, revision: 1, created: true, changed: true, files: draft.files };
}

function mergedInputs(previous: readonly FileRow[], request: SkillSaveRequest): FileInput[] {
  const written = new Set(request.files.map((file) => file.path));
  const dropped = new Set(request.remove);
  const kept = previous.filter((file) => !written.has(file.path) && !dropped.has(file.path)).map((file) => ({ path: file.path, executable: file.executable, keep: file.sha256 }));
  const executable = new Map(previous.map((file) => [file.path, file.executable]));
  return [...kept, ...request.files.map((file) => textInput(file, executable.get(file.path) ?? null))];
}

async function updateSkill(s: Saving, skill: SkillRecord, request: SkillSaveRequest): Promise<SavedSkill> {
  const previous = await revisionFiles(s.db, skill.id, skill.revision);
  const draft = await draftOf(s.db, s.key, s.who.owner, skill.name, mergedInputs(previous, request), previous);
  const changed = await s.db.transaction(async (tx) => {
    await lockSkills(tx, s.who.owner);
    const now = await ownSkill(tx, s.who, skill.name);
    if (now?.id !== skill.id || now.revision !== skill.revision) throw raced(skill.name);
    return commitRevision(tx, writerOf(s), now, draft);
  });
  return { name: skill.name, revision: changed ? skill.revision + 1 : skill.revision, created: false, changed, files: changed ? draft.files : previous };
}

export async function saveOwnSkill(s: Saving, request: SkillSaveRequest): Promise<SavedSkill> {
  checkedName(request.name);
  const skill = await ownSkill(s.db, s.who, request.name);
  return skill === null ? createSkill(s, request) : updateSkill(s, skill, request);
}
