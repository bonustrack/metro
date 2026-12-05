import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { SKILL_MD, withSkillName } from '@metro-labs/core/skill-check';
import { ApiError } from '@metro-labs/http/api-error';
import type { Database } from '../db/client.js';
import { lockSkills } from '../db/skill-blobs.js';
import { importAgentOf, keepImport, keptImport, type ImportAgent } from '../db/skill-imports.js';
import { revisionFiles } from '@metro-labs/connectors/db/skills';
import { insertSkill, skillNamed } from '../db/skills.js';
import { filesInput, type FileInput } from './files.js';
import { giveToAgent, importSource, type ImportedSource } from './import-source.js';
import { limitsOf, sealKey, type SkillsDeps } from './model.js';
import { commitRevision, draftOf, sameFiles, type Draft, type Writer } from './revise.js';

const SKILLS_MAX = 200;
const NAME_MAX = 64;
const NAME_TRIES = 20;

export interface ImportAnswer {
  imported: { name: string; as: string; id: string }[];
  refused: { name: string; reason: string }[];
  source: ImportedSource | null;
}

interface ImportSkill {
  name: string;
  files: unknown;
}

interface Placing {
  tx: Database;
  writer: Writer;
  key: Buffer;
  agent: string;
  slug: string;
}

function skillsOf(raw: unknown): ImportSkill[] {
  if (!Array.isArray(raw) || raw.length > SKILLS_MAX) throw new ApiError(`skills must be a list of at most ${String(SKILLS_MAX)} skills.`, 400);
  const skills = raw.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name === '' || entry.name.length > 200) throw new ApiError('Every skill needs a name.', 400);
    return { name: entry.name, files: entry.files };
  });
  return skills.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function importFiles(raw: unknown): FileInput[] {
  if (!Array.isArray(raw)) throw new ApiError('files must be a list.', 400);
  return filesInput(raw.map((file: unknown) => (isRecord(file) ? { path: file.path, base64: file.base64, executable: file.executable } : file)));
}

const slugOf = (agent: ImportAgent): string => agent.slug ?? (agent.id.toLowerCase().replace(/[^a-z0-9]/g, '') || 'agent');

export function suffixedName(name: string, slug: string, n: number): string {
  const tail = n === 1 ? `-${slug}` : `-${slug}-${String(n)}`;
  return `${name.slice(0, Math.max(1, NAME_MAX - tail.length)).replace(/-+$/, '')}${tail}`.slice(0, NAME_MAX);
}

function renamed(inputs: readonly FileInput[], name: string): FileInput[] {
  return inputs.map((input) => {
    if (input.path !== SKILL_MD || !('bytes' in input)) return input;
    return { ...input, bytes: Buffer.from(withSkillName(input.bytes.toString('utf8'), name), 'utf8') };
  });
}

async function placeAs(p: Placing, name: string, draft: Draft): Promise<string | null> {
  const held = await skillNamed(p.tx, p.writer.owner, name);
  if (held !== null) return sameFiles(await revisionFiles(p.tx, held.id, held.revision), draft.files) ? held.id : null;
  const row = { id: newId(), owner: p.writer.owner, name, description: draft.description, origin: 'import' as const, source: null, createdBy: p.agent, createdAt: p.writer.now, updatedAt: p.writer.now };
  await insertSkill(p.tx, row);
  await commitRevision(p.tx, p.writer, { ...row, revision: 0 }, draft);
  return row.id;
}

async function place(p: Placing, name: string, inputs: readonly FileInput[]): Promise<{ as: string; id: string }> {
  for (let n = 0; n < NAME_TRIES; n += 1) {
    const candidate = n === 0 ? name : suffixedName(name, p.slug, n);
    const draft = await draftOf(p.tx, p.key, p.writer.owner, candidate, n === 0 ? inputs : renamed(inputs, candidate));
    const id = await placeAs(p, candidate, draft);
    if (id === null) continue;
    await giveToAgent(p.tx, p.writer, id, draft.files.reduce((sum, file) => sum + file.size, 0), p.agent);
    return { as: candidate, id };
  }
  throw new ApiError('Every name this skill could take is held by another skill of the organization.', 409);
}

async function importLocal(deps: SkillsDeps, key: Buffer, owner: string, agent: ImportAgent, skills: readonly ImportSkill[]): Promise<Omit<ImportAnswer, 'source'>> {
  const answer: Omit<ImportAnswer, 'source'> = { imported: [], refused: [] };
  const writer: Writer = { owner, by: null, now: deps.now(), limits: limitsOf(deps) };
  await deps.db().transaction(async (tx) => {
    await lockSkills(tx, owner);
    for (const skill of skills) {
      try {
        const inputs = importFiles(skill.files);
        const placed = await tx.transaction((step) => place({ tx: step, writer, key, agent: agent.id, slug: slugOf(agent) }, skill.name, inputs));
        answer.imported.push({ name: skill.name, ...placed });
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        answer.refused.push({ name: skill.name, reason: err.message });
      }
    }
  });
  return answer;
}

export async function importSkills(deps: SkillsDeps, owner: string, agentId: string, body: unknown): Promise<unknown> {
  const db = deps.db();
  const kept = await keptImport(db, agentId);
  if (kept !== null) return JSON.parse(kept) as unknown;
  const agent = await importAgentOf(db, owner, agentId);
  if (agent === null) throw new ApiError('no such agent', 404);
  if (agent.host === null) throw new ApiError('This agent has no server, so it has no skills of its own to import.', 409);
  const input = isRecord(body) ? body : {};
  const skills = skillsOf(input.skills);
  const key = sealKey(deps);
  const local = await importLocal(deps, key, owner, agent, skills);
  const source = input.source === undefined || input.source === null ? null : await importSource(deps, key, owner, agent.id, input.source);
  const answer: ImportAnswer = { ...local, source };
  const stored = await keepImport(db, agent.id, JSON.stringify(answer), deps.now());
  log.info({ owner, agent: agent.id, imported: local.imported.length, refused: local.refused.length, source: source?.status ?? null }, 'skills: an agent imported its own skills');
  return JSON.parse(stored) as unknown;
}
