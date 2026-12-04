import type { IncomingMessage } from 'node:http';
import { log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { readJsonBody } from '@metro-labs/http/api-http';
import type { Session } from '@metro-labs/http/user-token';
import type { OrganizationDeletionStore, OrganizationHoldings } from './db/organization-deletion.js';

export const AGENTS_LEFT = 'Move or delete its agents first.';
export const SIGNED_IN_HERE = 'You are using Metro in this organization. Switch to another organization first.';

const missing = (): ApiError => new ApiError('no such organization', 404);

function refusal(held: OrganizationHoldings, session: Session): string | null {
  if (held.agents.length > 0) return AGENTS_LEFT;
  if (session.organization === held.organization.id) return SIGNED_IN_HERE;
  return null;
}

export async function organizationDeletionView(store: OrganizationDeletionStore, session: Session, id: string): Promise<unknown> {
  const held = await store.holdings(id);
  if (held === null) throw missing();
  const reason = refusal(held, session);
  return { organization: held.organization, deletable: reason === null, reason, members: held.members, agents: held.agents, counts: held.rows };
}

function checkConfirmation(body: unknown, held: OrganizationHoldings): void {
  const typed = isRecord(body) && typeof body.confirm === 'string' ? body.confirm.trim() : '';
  const { id, slug } = held.organization;
  if (typed === '' || (typed !== slug && typed !== id)) throw new ApiError(`send the slug of the organization, ${slug}, to delete it`, 400);
}

export async function confirmOrganizationDeletion(req: IncomingMessage, store: OrganizationDeletionStore, session: Session, id: string): Promise<unknown> {
  const body = await readJsonBody(req);
  const done = await store.remove(id, (held) => {
    checkConfirmation(body, held);
    const reason = refusal(held, session);
    if (reason !== null) throw new ApiError(reason, 409);
  });
  if (done === null) throw missing();
  log.info({ by: session.userId, organization: id, slug: done.organization.slug, counts: done.rows, cleared: done.cleared }, 'admin: organization deleted');
  return { deleted: true, organization: done.organization, counts: done.rows };
}
