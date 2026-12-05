import { newId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { githubSource } from '@metro-labs/http/github-skills';
import { sealSecret } from '@metro-labs/connectors/secrets';
import type { Database } from '../db/client.js';
import { lockSkills } from '../db/skill-blobs.js';
import { claimSource, insertSource, listSourceRows, sourceOf, sourceSkillRows, type SourceStatus } from '../db/skill-sources.js';
import { revisionFiles } from '@metro-labs/connectors/db/skills';
import { agentLoads, giveSkill, skillAgentIds } from '../db/skills.js';
import { limitsOf, type SkillsDeps } from './model.js';
import { checkLoads, type Writer } from './revise.js';
import { SOURCES_MAX } from './sources.js';
import { SYNC_CLAIM_MS, syncSource } from './sync.js';

export interface ImportedSource {
  id: string | null;
  status: SourceStatus;
  problem: string | null;
}

export async function giveToAgent(tx: Database, writer: Writer, skill: string, size: number, agent: string): Promise<void> {
  if (((await skillAgentIds(tx, writer.owner, [skill])).get(skill) ?? []).includes(agent)) return;
  checkLoads(await agentLoads(tx, writer.owner, [agent], skill), [agent], size, writer.limits, true);
  await giveSkill(tx, skill, agent, agent, writer.now);
}

async function sourceId(deps: SkillsDeps, key: Buffer, owner: string, agent: string, raw: unknown): Promise<string> {
  const input = githubSource(raw);
  const rows = await listSourceRows(deps.db(), owner);
  const same = rows.find((row) => row.repository === input.repository && row.ref === input.ref && row.folder === input.folder);
  if (same !== undefined) return same.id;
  if (rows.length >= SOURCES_MAX) throw new ApiError(`An organization keeps ${String(SOURCES_MAX)} GitHub sources at most, so this one was not added.`, 409);
  const id = newId();
  const token = sealSecret(key, owner, id, input.token, 'skill-source');
  await insertSource(deps.db(), { id, owner, repository: input.repository, ref: input.ref, folder: input.folder, token, createdBy: agent, createdAt: deps.now() });
  return id;
}

async function giveSourceSkills(deps: SkillsDeps, owner: string, agent: string, source: string): Promise<string[]> {
  const missed: string[] = [];
  const writer: Writer = { owner, by: null, now: deps.now(), limits: limitsOf(deps) };
  await deps.db().transaction(async (tx) => {
    await lockSkills(tx, owner);
    for (const skill of await sourceSkillRows(tx, source)) {
      try {
        await tx.transaction(async (step) => {
          const size = (await revisionFiles(step, skill.id, skill.revision)).reduce((sum, file) => sum + file.size, 0);
          await giveToAgent(step, writer, skill.id, size, agent);
        });
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        missed.push(skill.name);
      }
    }
  });
  return missed;
}

export async function importSource(deps: SkillsDeps, key: Buffer, owner: string, agent: string, raw: unknown): Promise<ImportedSource> {
  let id: string;
  try {
    id = await sourceId(deps, key, owner, agent, raw);
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return { id: null, status: 'error', problem: err.message };
  }
  const claimed = await claimSource(deps.db(), owner, id, deps.now(), SYNC_CLAIM_MS);
  if (claimed !== null) await syncSource(deps, claimed, true);
  const row = await sourceOf(deps.db(), owner, id);
  if (row === null) return { id: null, status: 'error', problem: 'The source was removed while it synced.' };
  if (row.status !== 'ok') return { id, status: row.status, problem: row.problem };
  const missed = await giveSourceSkills(deps, owner, agent, id);
  if (missed.length > 0) return { id, status: 'error', problem: `These skills of the source could not be given to this agent: ${missed.join(', ')}.` };
  return { id, status: 'ok', problem: row.problem };
}
