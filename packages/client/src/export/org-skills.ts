import { ForbiddenError, HttpError } from '../api/client.js';
import {
  createOrgSkill,
  downloadSkillFile,
  fetchAgentSkills,
  fetchOrgSkill,
  fetchOrgSkills,
  saveOrgSkill,
  setSkillAgents,
  uploadSkillBytes,
  type SkillDetail,
  type SkillFile,
  type SkillFileInput,
  type SkillRow,
} from '../api/org-skills.js';
import { buffer, fromBase64, toBase64 } from './bytes.js';
import type { PackedSkill, PackedSkillFile } from './pack.js';
import { sha256OfBytes } from './primitives.js';

export const ORG_PLACE = 'Organization';
const SKILL_MD = 'SKILL.md';
const MB = 1024 * 1024;
const INLINE_LIMIT = MB;
const INLINE_BUDGET = 8 * MB;
const ADMIN_ONLY = 'Only an admin of the organization can import skills.';

export interface RefusedSkill {
  name: string;
  reason: string;
}

export interface SkillsLanded {
  written: number;
  skipped: number;
  refused: RefusedSkill[];
}

interface SkillBytes {
  path: string;
  bytes: Uint8Array;
  text: string | null;
  executable: boolean;
  sha256: string;
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const flags = (executable: boolean): { executable?: true } => (executable ? { executable: true } : {});

async function packedFile(file: SkillFile, download: (path: string) => Promise<Blob>): Promise<PackedSkillFile> {
  if (file.text !== null && (await sha256OfBytes(utf8(file.text))) === file.sha256) return { path: file.path, ...flags(file.executable), text: file.text };
  const bytes = new Uint8Array(await (await download(file.path)).arrayBuffer());
  return { path: file.path, ...flags(file.executable), base64: toBase64(bytes) };
}

export async function packedSkillOf(detail: SkillDetail, download: (path: string) => Promise<Blob>): Promise<PackedSkill> {
  const packed: PackedSkillFile[] = [];
  for (const file of detail.files) packed.push(await packedFile(file, download));
  const manifest = packed.find((file) => file.path === SKILL_MD);
  const text = manifest === undefined ? '' : 'text' in manifest ? manifest.text : new TextDecoder('utf-8', { ignoreBOM: true }).decode(fromBase64(manifest.base64));
  return { place: ORG_PLACE, name: detail.skill.name, text, files: packed.filter((file) => file.path !== SKILL_MD) };
}

export async function gatherOrgSkills(agent: string): Promise<PackedSkill[]> {
  const out: PackedSkill[] = [];
  for (const row of await fetchAgentSkills(agent)) {
    const detail = await fetchOrgSkill(row.id);
    out.push(await packedSkillOf(detail, (path) => downloadSkillFile(row.id, path, detail.skill.revision)));
  }
  return out;
}

async function bytesOf(path: string, content: { text: string } | { base64: string }, executable: boolean): Promise<SkillBytes> {
  const text = 'text' in content ? content.text : null;
  const bytes = 'text' in content ? utf8(content.text) : fromBase64(content.base64);
  return { path, bytes, text, executable, sha256: await sha256OfBytes(bytes) };
}

export async function skillBytes(skill: PackedSkill): Promise<SkillBytes[]> {
  const others = (skill.files ?? []).filter((file) => file.path !== SKILL_MD);
  const out = [await bytesOf(SKILL_MD, { text: skill.text }, false)];
  for (const file of others) out.push(await bytesOf(file.path, file, file.executable === true));
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const fileKey = (file: Pick<SkillBytes, 'path' | 'sha256' | 'executable'>): string => `${file.path}\n${file.sha256}\n${String(file.executable)}`;

export function sameFiles(stored: readonly SkillFile[], files: readonly SkillBytes[]): boolean {
  const kept = new Set(stored.map(fileKey));
  return stored.length === files.length && files.every((file) => kept.has(fileKey(file)));
}

const inline = (file: SkillBytes): SkillFileInput =>
  file.text === null ? { path: file.path, ...flags(file.executable), base64: toBase64(file.bytes) } : { path: file.path, ...flags(file.executable), text: file.text };

export function splitInline(files: readonly SkillBytes[]): { now: SkillBytes[]; later: SkillBytes[] } {
  let budget = 0;
  const now: SkillBytes[] = [];
  const later: SkillBytes[] = [];
  for (const file of files) {
    const fits = file.path === SKILL_MD || (file.bytes.length <= INLINE_LIMIT && budget + file.bytes.length <= INLINE_BUDGET);
    if (fits) budget += file.bytes.length;
    (fits ? now : later).push(file);
  }
  return { now, later };
}

async function createSkill(name: string, files: readonly SkillBytes[]): Promise<SkillRow> {
  const { now, later } = splitInline(files);
  const row = await createOrgSkill(name, now.map(inline));
  if (later.length === 0) return row;
  for (const file of later) await uploadSkillBytes(row.id, buffer(file.bytes));
  return saveOrgSkill(row.id, row.revision, files.map((file) => ({ path: file.path, ...flags(file.executable), keep: file.sha256 })));
}

function refusal(err: unknown): string | null {
  if (err instanceof ForbiddenError) return err.message === '' ? ADMIN_ONLY : err.message;
  return err instanceof HttpError && err.status >= 400 && err.status < 500 ? err.message : null;
}

type Outcome = 'written' | 'skipped' | RefusedSkill;

async function give(row: SkillRow, agent: string): Promise<Outcome> {
  if (row.agents.includes(agent)) return 'skipped';
  await setSkillAgents(row.id, [...row.agents, agent]);
  return 'written';
}

async function importOne(skill: PackedSkill, agent: string, known: readonly SkillRow[]): Promise<Outcome> {
  const files = await skillBytes(skill);
  const same = known.find((row) => row.name === skill.name);
  if (same === undefined) return give(await createSkill(skill.name, files), agent);
  const detail = await fetchOrgSkill(same.id);
  if (!sameFiles(detail.files, files)) return { name: skill.name, reason: `The organization already has a skill named ${skill.name} with other files.` };
  return give(detail.skill, agent);
}

async function settled(skill: PackedSkill, agent: string, known: readonly SkillRow[]): Promise<Outcome> {
  try {
    return await importOne(skill, agent, known);
  } catch (err) {
    const reason = refusal(err);
    if (reason === null) throw err;
    return { name: skill.name, reason };
  }
}

export async function applyOrgSkills(agent: string, skills: readonly PackedSkill[], admin: boolean): Promise<SkillsLanded> {
  const landed: SkillsLanded = { written: 0, skipped: 0, refused: [] };
  if (skills.length === 0) return landed;
  if (!admin) return { ...landed, refused: skills.map((skill) => ({ name: skill.name, reason: ADMIN_ONLY })) };
  const known = (await fetchOrgSkills()).skills;
  for (const skill of skills) {
    const outcome = await settled(skill, agent, known);
    if (outcome === 'written') landed.written += 1;
    else if (outcome === 'skipped') landed.skipped += 1;
    else landed.refused.push(outcome);
  }
  return landed;
}

export function refusedWords(refused: readonly RefusedSkill[]): string | null {
  if (refused.length === 0) return null;
  return `Skills not imported: ${refused.map((skill) => `${skill.name} (${skill.reason.replace(/\.$/, '')})`).join('; ')}.`;
}
