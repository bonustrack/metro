import { and, gt, inArray, or } from 'drizzle-orm';
import { errMsg, log } from '@metro-labs/core/log';
import { mayAnswer } from '../agents/remote.js';
import type { Database } from '../db/client.js';
import { mcpApprovals } from '../db/schema.js';
import { accessOf, mayAgent, type Access } from '../roles/access.js';
import type { Listener, LiveHub } from './hub.js';

const EVERY_MS = 1_000;
const LOOKBACK_MS = 15_000;
const ROWS_MAX = 1_000;

export interface ApprovalChange {
  id: string;
  owner: string;
  agent: string | null;
  userId: string | null;
  connector: string;
  state: string;
}

export interface ApprovalWatchDeps {
  db: () => Database;
  hub: LiveHub;
  now: () => number;
  everyMs?: number;
}

export async function changedApprovals(db: Database, owners: readonly string[], since: number): Promise<ApprovalChange[]> {
  if (owners.length === 0) return [];
  return db
    .select({ id: mcpApprovals.id, owner: mcpApprovals.owner, agent: mcpApprovals.agent, userId: mcpApprovals.userId, connector: mcpApprovals.connector, state: mcpApprovals.state })
    .from(mcpApprovals)
    .where(and(inArray(mcpApprovals.owner, [...owners]), or(gt(mcpApprovals.requestedAt, since), gt(mcpApprovals.answeredAt, since))))
    .limit(ROWS_MAX);
}

const personSees = (listener: Listener, row: ApprovalChange): boolean => row.userId !== null && (listener.session.role === 'admin' || listener.session.userId === row.userId);

async function tellOwner(db: Database, hub: LiveHub, owner: string, rows: readonly ApprovalChange[]): Promise<void> {
  const listeners = hub.listenersOf(owner);
  if (rows.some((row) => row.agent === null)) hub.deliver(owner, { t: 'access' }, (listener) => rows.some((row) => row.agent === null && personSees(listener, row)));
  const held = rows.filter((row) => row.agent !== null);
  if (held.length === 0) return;
  const reads = new Map<string, Promise<Access>>();
  const accessFor = (listener: Listener): Promise<Access> => {
    const known = reads.get(listener.session.userId) ?? accessOf(db, listener.session);
    reads.set(listener.session.userId, known);
    return known;
  };
  const seen = await Promise.all(listeners.map(async (listener) => ({ listener, access: await accessFor(listener) })));
  for (const agent of new Set(held.map((row) => row.agent ?? ''))) {
    const shown = new Set(seen.filter(({ access }) => mayAgent(access, agent) && held.some((row) => row.agent === agent && mayAnswer(access, row))).map(({ listener }) => listener));
    hub.deliver(owner, { t: 'approvals', agent }, (listener) => shown.has(listener));
  }
}

export async function tellApprovals(db: Database, hub: LiveHub, rows: readonly ApprovalChange[]): Promise<void> {
  const owners = new Set(rows.map((row) => row.owner));
  await Promise.all([...owners].map((owner) => tellOwner(db, hub, owner, rows.filter((row) => row.owner === owner))));
}

export function watchApprovals(deps: ApprovalWatchDeps): () => void {
  const told = new Map<string, number>();
  let busy = false;
  const pass = async (): Promise<void> => {
    const now = deps.now();
    for (const [key, at] of told) if (at < now - 2 * LOOKBACK_MS) told.delete(key);
    const owners = [...deps.hub.owners()];
    if (owners.length === 0) return;
    const fresh = (await changedApprovals(deps.db(), owners, now - LOOKBACK_MS)).filter((row) => !told.has(`${row.id}:${row.state}`));
    for (const row of fresh) told.set(`${row.id}:${row.state}`, now);
    if (fresh.length > 0) await tellApprovals(deps.db(), deps.hub, fresh);
  };
  const tick = (): void => {
    if (busy) return;
    busy = true;
    pass()
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'live: approval changes could not be read');
      })
      .finally(() => {
        busy = false;
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'live: the approval watch could not go on');
      });
  };
  const timer = setInterval(tick, deps.everyMs ?? EVERY_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
