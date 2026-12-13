import { log } from '@metro-labs/core/log';
import { failureText, isNotMigrated } from '@metro-labs/connectors/db/errors';
import { lockSkills } from '@metro-labs/connectors/db/skill-writes';
import { sweepBlobs, sweepOwners } from '../db/skill-blobs.js';
import { claimDueSources } from '../db/skill-sources.js';
import type { SkillsDeps } from './model.js';
import { SYNC_CLAIM_MS, syncSource } from './sync.js';

const TICK_MS = 60_000;
const CLAIM_MAX = 5;
const SWEEP_EVERY_MS = 10 * 60_000;
export const UPLOAD_KEEP_MS = 60 * 60_000;

export async function syncDueSources(deps: SkillsDeps): Promise<number> {
  const rows = await claimDueSources(deps.db(), deps.now(), SYNC_CLAIM_MS, CLAIM_MAX);
  for (const row of rows) await syncSource(deps, row, false);
  return rows.length;
}

export async function sweepSkillBlobs(deps: Pick<SkillsDeps, 'db' | 'now'>): Promise<number> {
  const before = deps.now() - UPLOAD_KEEP_MS;
  let removed = 0;
  for (const owner of await sweepOwners(deps.db(), before)) {
    removed += await deps.db().transaction(async (tx) => {
      await lockSkills(tx, owner);
      return sweepBlobs(tx, owner, before);
    });
  }
  if (removed > 0) log.info({ removed }, 'skills: unused uploads removed');
  return removed;
}

export function startSkillsLoop(deps: SkillsDeps): () => void {
  let busy = false;
  let quiet = false;
  let sweptAt = Number.NEGATIVE_INFINITY;
  const failed = (err: unknown): void => {
    if (quiet) return;
    quiet = true;
    if (isNotMigrated(err)) log.warn('skills: the skills tables are not migrated yet, so GitHub sources wait');
    else log.warn({ err: failureText(err) }, 'skills: the sync loop failed, later failures stay quiet until it works');
  };
  const tick = async (): Promise<void> => {
    if (deps.now() - sweptAt >= SWEEP_EVERY_MS) {
      sweptAt = deps.now();
      await sweepSkillBlobs(deps);
    }
    if (deps.seal() !== null) await syncDueSources(deps);
    quiet = false;
  };
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    tick()
      .catch(failed)
      .finally(() => {
        busy = false;
      });
  }, TICK_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
