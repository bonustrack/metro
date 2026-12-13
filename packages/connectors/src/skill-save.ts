import { createHash } from 'node:crypto';
import { checkSkill, SKILL_MD, SkillCheckError, type SkillMetadata } from '@metro-labs/core/skill-check';
import { ApiError } from '@metro-labs/http/api-error';
import type { Database } from './db/database.js';
import { agentLoads, blobSizes, insertRevision, saveBlobs, skillAgentIds, skillsUsage, type AgentLoad, type SealedBlob, type SkillRecord } from './db/skill-writes.js';
import { openSkillBlob, revisionFiles, type FileRow } from './db/skills.js';
import { sealBytes } from './secrets.js';

const MIB = 1024 * 1024;

export const SKILLS_USAGE_MAX = 24 * MIB;
const AGENT_SKILLS_MAX = 64;
const AGENT_SKILL_BYTES_MAX = 32 * MIB;

export interface SkillLimits {
  usage: number;
  agentSkills: number;
  agentBytes: number;
}

export const SKILL_LIMITS: SkillLimits = { usage: SKILLS_USAGE_MAX, agentSkills: AGENT_SKILLS_MAX, agentBytes: AGENT_SKILL_BYTES_MAX };

export type FileInput = { path: string; executable: boolean | null } & ({ bytes: Buffer } | { keep: string });

export interface Draft {
  description: string;
  files: FileRow[];
  blobs: SealedBlob[];
}

export interface Writer {
  owner: string;
  by: string | null;
  now: number;
  limits: SkillLimits;
}

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const sizeOf = (files: readonly FileRow[]): number => files.reduce((sum, file) => sum + file.size, 0);

export function checked(name: string, files: readonly FileRow[], manifest: Uint8Array): SkillMetadata {
  try {
    return checkSkill(name, files, manifest);
  } catch (err) {
    if (err instanceof SkillCheckError) throw new ApiError(err.message, err.status);
    throw err;
  }
}

async function keptSizes(db: Database, owner: string, inputs: readonly FileInput[]): Promise<Map<string, number>> {
  const kept = inputs.flatMap((input) => ('keep' in input ? [input.keep] : []));
  const sizes = await blobSizes(db, owner, kept);
  const lost = inputs.find((input) => 'keep' in input && !sizes.has(input.keep));
  if (lost !== undefined) throw new ApiError(`${lost.path} keeps a file this organization no longer stores. Send it again.`, 400);
  return sizes;
}

function fileRow(input: FileInput, sizes: Map<string, number>, previous: readonly FileRow[]): FileRow {
  const sha256 = 'keep' in input ? input.keep : sha256Of(input.bytes);
  const size = 'keep' in input ? (sizes.get(input.keep) ?? 0) : input.bytes.byteLength;
  const before = previous.find((file) => file.path === input.path && file.sha256 === sha256);
  return { path: input.path, sha256, size, executable: input.executable ?? before?.executable ?? false };
}

async function manifestOf(db: Database, key: Buffer, owner: string, inputs: readonly FileInput[]): Promise<Uint8Array> {
  const root = inputs.find((input) => input.path === SKILL_MD);
  if (root === undefined) return new Uint8Array();
  return 'keep' in root ? openSkillBlob(db, key, owner, root.keep) : root.bytes;
}

export async function draftOf(db: Database, key: Buffer, owner: string, name: string, inputs: readonly FileInput[], previous: readonly FileRow[] = []): Promise<Draft> {
  const sizes = await keptSizes(db, owner, inputs);
  const files = inputs.map((input) => fileRow(input, sizes, previous));
  const { description } = checked(name, files, await manifestOf(db, key, owner, inputs));
  const fresh = new Map<string, Buffer>();
  for (const input of inputs) if ('bytes' in input) fresh.set(sha256Of(input.bytes), input.bytes);
  const stored = await blobSizes(db, owner, [...fresh.keys()]);
  const blobs = [...fresh].filter(([sha256]) => !stored.has(sha256)).map(([sha256, bytes]) => ({ sha256, size: bytes.byteLength, body: sealBytes(key, owner, sha256, bytes, 'skill') }));
  return { description, files, blobs };
}

export async function addBlobs(tx: Database, writer: Writer, adding: readonly SealedBlob[]): Promise<void> {
  const used = await skillsUsage(tx, writer.owner);
  if (used + adding.reduce((sum, blob) => sum + blob.size, 0) > writer.limits.usage) {
    throw new ApiError(`The skills of this organization would take more than ${String(Math.round(writer.limits.usage / MIB))} MiB, every revision included. Delete skills you no longer need.`, 413);
  }
  await saveBlobs(tx, writer.owner, adding, writer.now);
}

async function storeBlobs(tx: Database, writer: Writer, draft: Draft): Promise<void> {
  const stored = await blobSizes(tx, writer.owner, draft.files.map((file) => file.sha256));
  const fresh = new Map(draft.blobs.map((blob) => [blob.sha256, blob]));
  const lost = draft.files.find((file) => !stored.has(file.sha256) && !fresh.has(file.sha256));
  if (lost !== undefined) throw new ApiError(`${lost.path} keeps a file this organization no longer stores. Send it again.`, 400);
  await addBlobs(tx, writer, [...fresh.values()].filter((blob) => !stored.has(blob.sha256)));
}

export function checkLoads(loads: Map<string, AgentLoad>, agents: readonly string[], size: number, limits: SkillLimits, adding: boolean): void {
  for (const agent of agents) {
    const load = loads.get(agent) ?? { skills: 0, bytes: 0 };
    if (adding && load.skills + 1 > limits.agentSkills) throw new ApiError(`Agent ${agent} would have more than ${String(limits.agentSkills)} skills.`, 413);
    if (load.bytes + size > limits.agentBytes) throw new ApiError(`Agent ${agent} would hold more than ${String(Math.round(limits.agentBytes / MIB))} MiB of skills.`, 413);
  }
}

const fileKey = (file: FileRow): string => `${file.path}\n${file.sha256}\n${String(file.executable)}`;

export const sameFiles = (a: readonly FileRow[], b: readonly FileRow[]): boolean =>
  a.length === b.length && JSON.stringify(a.map(fileKey).sort()) === JSON.stringify(b.map(fileKey).sort());

export async function commitRevision(tx: Database, writer: Writer, skill: SkillRecord, draft: Draft): Promise<boolean> {
  if (skill.revision > 0 && sameFiles(await revisionFiles(tx, skill.id, skill.revision), draft.files)) return false;
  const holders = (await skillAgentIds(tx, writer.owner, [skill.id])).get(skill.id) ?? [];
  checkLoads(await agentLoads(tx, writer.owner, holders, skill.id), holders, sizeOf(draft.files), writer.limits, false);
  await storeBlobs(tx, writer, draft);
  await insertRevision(tx, { skill: skill.id, revision: skill.revision + 1, description: draft.description, files: draft.files, by: writer.by, now: writer.now });
  return true;
}
