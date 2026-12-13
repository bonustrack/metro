import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { SKILL_MD } from '@metro-labs/core/skill-check';
import { ApiError } from '@metro-labs/http/api-error';
import { sealBytes } from '@metro-labs/connectors/secrets';
import type { Database } from '../db/client.js';
import { blobSizes, insertSkill, lockSkills, skillsUsage, type SealedBlob, type SkillRecord } from '@metro-labs/connectors/db/skill-writes';
import { openSkillBlob, revisionFiles, type FileRow } from '@metro-labs/connectors/db/skills';
import { listSkillRows } from '../db/skills.js';
import { copyDestination, requireAdminOfBoth, type CopyMemberships } from '../organization-copy.js';
import { admin, limitsOf, sealKey, type Caller, type SkillsDeps } from './model.js';
import { checked, commitRevision, type Writer } from '@metro-labs/connectors/skill-save';

export const COPY_SKILLS_MAX = 200;

const MIB = 1024 * 1024;
const REFUSAL = 'Copying skills needs active admin membership in both organizations.';

export interface SkillsCopyDeps extends SkillsDeps {
  organizations: CopyMemberships;
}

export interface CopyAnswer {
  organization: string;
  copied: { id: string; name: string; copy: string }[];
  skipped: { id: string; name: string | null; reason: string }[];
}

interface Planned {
  skill: SkillRecord;
  files: FileRow[];
}

interface Copying {
  key: Buffer;
  source: string;
  by: string;
  writer: Writer;
}

function idsOf(raw: unknown): string[] {
  const wrong = (): ApiError => new ApiError(`skills must be a list of 1 to ${String(COPY_SKILLS_MAX)} skill ids.`, 400);
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > COPY_SKILLS_MAX) throw wrong();
  const ids = raw.map((value: unknown) => {
    const id = parseId(value);
    if (id === null) throw wrong();
    return id;
  });
  return [...new Set(ids)];
}

async function plan(tx: Database, source: string, target: string, ids: readonly string[], answer: CopyAnswer): Promise<Planned[]> {
  const found = new Map((await listSkillRows(tx, source, ids)).map((row) => [row.id, row]));
  const taken = new Set((await listSkillRows(tx, target)).map((row) => row.name));
  const planned: Planned[] = [];
  for (const id of ids) {
    const skill = found.get(id);
    if (skill === undefined) answer.skipped.push({ id, name: null, reason: 'This skill is no longer in this organization.' });
    else if (taken.has(skill.name)) answer.skipped.push({ id, name: skill.name, reason: 'The other organization already has a skill with this name.' });
    else planned.push({ skill, files: await revisionFiles(tx, skill.id, skill.revision) });
  }
  return planned;
}

const megabytes = (bytes: number): string => (bytes / MIB).toFixed(1);

async function checkRoom(tx: Database, writer: Writer, planned: readonly Planned[]): Promise<void> {
  const sizes = new Map(planned.flatMap((item) => item.files.map((file) => [file.sha256, file.size] as const)));
  const stored = await blobSizes(tx, writer.owner, [...sizes.keys()]);
  const adding = [...sizes].reduce((sum, [sha256, size]) => sum + (stored.has(sha256) ? 0 : size), 0);
  const free = Math.max(0, writer.limits.usage - (await skillsUsage(tx, writer.owner)));
  if (adding <= free) return;
  throw new ApiError(`These skills need ${megabytes(adding)} MB in the other organization, which has ${megabytes(free)} MB free of its ${megabytes(writer.limits.usage)} MB. Copy fewer skills, or delete skills there first.`, 413);
}

async function readSource(tx: Database, key: Buffer, owner: string, sha256: string): Promise<Buffer> {
  try {
    return await openSkillBlob(tx, key, owner, sha256);
  } catch (err) {
    if (err instanceof ApiError && err.status >= 500) throw new ApiError('A file of this skill could not be read, so it was not copied.', 409);
    throw err;
  }
}

async function copyOne(tx: Database, { key, source, by, writer }: Copying, item: Planned): Promise<string> {
  const stored = await blobSizes(tx, writer.owner, item.files.map((file) => file.sha256));
  const opened = new Map<string, Buffer>();
  for (const file of item.files) {
    if ((file.path === SKILL_MD || !stored.has(file.sha256)) && !opened.has(file.sha256)) opened.set(file.sha256, await readSource(tx, key, source, file.sha256));
  }
  const root = item.files.find((file) => file.path === SKILL_MD);
  const { description } = checked(item.skill.name, item.files, (root === undefined ? undefined : opened.get(root.sha256)) ?? new Uint8Array());
  const blobs: SealedBlob[] = [...opened]
    .filter(([sha256]) => !stored.has(sha256))
    .map(([sha256, bytes]) => ({ sha256, size: bytes.byteLength, body: sealBytes(key, writer.owner, sha256, bytes, 'skill') }));
  const row = { id: newId(), owner: writer.owner, name: item.skill.name, description, origin: 'page' as const, source: null, createdBy: by, createdAt: writer.now, updatedAt: writer.now };
  await insertSkill(tx, row);
  await commitRevision(tx, writer, { ...row, revision: 0 }, { description, files: item.files, blobs });
  return row.id;
}

export async function copySkills(deps: SkillsCopyDeps, caller: Caller, body: unknown): Promise<CopyAnswer> {
  admin(caller);
  const input = isRecord(body) ? body : {};
  const organization = copyDestination(input.organization, caller.owner);
  const ids = idsOf(input.skills);
  await requireAdminOfBoth(deps.organizations, caller.session.userId, [caller.owner, organization], REFUSAL);
  const by = caller.session.userId;
  const copying: Copying = { key: sealKey(deps), source: caller.owner, by, writer: { owner: organization, by, now: deps.now(), limits: limitsOf(deps) } };
  const answer: CopyAnswer = { organization, copied: [], skipped: [] };
  await deps.db().transaction(async (tx) => {
    for (const owner of [caller.owner, organization].sort()) await lockSkills(tx, owner);
    const planned = await plan(tx, caller.owner, organization, ids, answer);
    await checkRoom(tx, copying.writer, planned);
    for (const item of planned) {
      try {
        const copy = await tx.transaction((step) => copyOne(step, copying, item));
        answer.copied.push({ id: item.skill.id, name: item.skill.name, copy });
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        answer.skipped.push({ id: item.skill.id, name: item.skill.name, reason: err.message });
      }
    }
  });
  log.info({ owner: caller.owner, organization, by, copied: answer.copied.length, skipped: answer.skipped.length }, 'skills: skills were copied to another organization');
  return answer;
}
