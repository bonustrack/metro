import { sql } from 'drizzle-orm';
import { isRecord } from '@metro-labs/core/is-record';
import { AGENT_CLOCK_SKEW_MS, withinSkew, type AgentProof } from '@metro-labs/http/agent-signature';
import { AGENT_NONCE_LIMITS, AgentAuthError, notEnrolled, type NonceLimits } from '../agent-auth.js';
import type { Database } from './database.js';

export interface AgentNonceStore {
  consume: (proof: AgentProof, owner: string) => Promise<void>;
}

const PRUNED_PER_REQUEST = 50;

function firstRow(result: unknown): Record<string, unknown> | undefined {
  const rows = Array.isArray(result) ? result : isRecord(result) ? result.rows : undefined;
  const row: unknown = Array.isArray(rows) ? rows[0] : undefined;
  return isRecord(row) ? row : undefined;
}

async function consumeIn(tx: Database, proof: AgentProof, owner: string, now: () => number, limits: NonceLimits): Promise<void> {
  const time = now();
  if (!withinSkew(proof.time, time)) throw notEnrolled();
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`metro-nonce:${proof.keyId}`}, 0))`);
  const verdict = firstRow(
    await tx.execute(sql`
      WITH gone AS (
        DELETE FROM agent_nonces WHERE ctid IN (
          SELECT ctid FROM agent_nonces
          WHERE expires_at < ${time}::bigint AND NOT (key_id = ${proof.keyId} AND nonce = ${proof.nonce})
          LIMIT ${PRUNED_PER_REQUEST} FOR UPDATE SKIP LOCKED
        )
      ),
      live AS (
        SELECT
          (SELECT count(*) FROM agent_nonce_guard WHERE id = 'requests')::int AS ready,
          coalesce(bool_or(key_id = ${proof.keyId} AND nonce = ${proof.nonce}), false) AS replay,
          (count(*) FILTER (WHERE key_id = ${proof.keyId}))::int AS per_key,
          (count(*) FILTER (WHERE owner = ${owner}))::int AS per_owner,
          count(*)::int AS total
        FROM agent_nonces WHERE expires_at >= ${time}::bigint
      ),
      kept AS (
        INSERT INTO agent_nonces (key_id, nonce, owner, expires_at)
        SELECT ${proof.keyId}, ${proof.nonce}, ${owner}, ${proof.time + AGENT_CLOCK_SKEW_MS}::bigint FROM live
        WHERE ready = 1 AND NOT replay AND per_key < ${limits.perKey}::int AND per_owner < ${limits.perOwner}::int AND total < ${limits.total}::int
        ON CONFLICT (key_id, nonce) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
          WHERE agent_nonces.expires_at < ${time}::bigint
        RETURNING 1
      )
      SELECT ready, replay, per_key, per_owner, total, (SELECT count(*) FROM kept)::int AS kept FROM live`),
  );
  if (verdict?.ready !== 1) throw new AgentAuthError('Metro cannot check agent requests yet.', 503);
  if (verdict.replay === true) throw notEnrolled();
  if (Number(verdict.per_key) >= limits.perKey) throw new AgentAuthError('This agent sent too many requests. Wait a few minutes, then try again.', 429);
  if (Number(verdict.per_owner) >= limits.perOwner) throw new AgentAuthError('The agents of this organization sent too many requests. Wait a few minutes, then try again.', 429);
  if (Number(verdict.total) >= limits.total) throw new AgentAuthError('Metro is busy checking agent requests. Try again in a few minutes.', 503);
  if (verdict.kept !== 1) throw notEnrolled();
}

export function agentNonceStore(db: () => Database, now: () => number, limits: NonceLimits = AGENT_NONCE_LIMITS): AgentNonceStore {
  return { consume: (proof, owner) => db().transaction((tx) => consumeIn(tx, proof, owner, now, limits)) };
}
