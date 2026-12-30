import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_PENDING_MAX, approvalLink, memberApprovalLink, TOO_MANY_PENDING } from '@metro-labs/http/approval-rules';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import type { GrantItem } from '@metro-labs/connectors/db/asker-access';
import { failureText } from '@metro-labs/connectors/db/errors';
import type { ApprovalRequest, RequestedApproval } from '@metro-labs/connectors/db/mcp-approvals';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import type { McpDeps } from './deps.js';
import { callerTag, type McpIdentity } from './identity.js';

export interface AskedItem {
  tool: string;
  connector: string;
}

export const askerToken = (identity: McpIdentity): { token?: string } => (isMemberIdentity(identity) || isTokenIdentity(identity) ? { token: identity.tokenId } : {});

const approvalOwner = (identity: McpIdentity): { owner: string; agent: string } | { owner: string; user: string } =>
  isMemberIdentity(identity) ? { owner: identity.owner, user: identity.user } : { owner: identity.owner, agent: identity.agent };

const PERSON_TOO_MANY = `${String(APPROVAL_PENDING_MAX)} approval requests are already waiting for you or an admin of your organization. Wait for answers before asking again.`;

export const deniedText = (identity: McpIdentity, id: string): string =>
  `${isMemberIdentity(identity) ? 'You or an admin of your organization' : 'The owner'} denied this call (approval ${id}). Do not repeat it.`;

export const policyWords = (identity: McpIdentity): string => (isMemberIdentity(identity) ? "your organization's policy" : "the owner's policy");

async function requested(deps: McpDeps, identity: McpIdentity, request: ApprovalRequest, now: number): Promise<RequestedApproval> {
  try {
    return await deps.approvals.request(approvalOwner(identity), request, now);
  } catch (err) {
    throw isMemberIdentity(identity) && err instanceof ApiError && err.message === TOO_MANY_PENDING ? new ApiError(PERSON_TOO_MANY, err.status) : err;
  }
}

type LinkOf = (id: string) => string;

async function personLinks(deps: McpDeps, owner: string): Promise<LinkOf> {
  const slug = await deps.orgSlug(owner).catch((err: unknown) => {
    log.warn({ owner, err: failureText(err) }, 'mcp: the organization slug could not be read, so the approval link names its id');
    return null;
  });
  return (id) => memberApprovalLink(deps.oauth.appUrl, { owner, ownerSlug: slug }, id);
}

export async function approvalLinks(deps: McpDeps, identity: McpIdentity): Promise<LinkOf> {
  if (isMemberIdentity(identity)) return personLinks(deps, identity.owner);
  const names = await deps.names(identity.owner, identity.agent).catch((err: unknown) => {
    log.warn({ agent: identity.agent, err: failureText(err) }, 'mcp: the slugs could not be read, so the approval link names the ids');
    return null;
  });
  return (id) => approvalLink(deps.oauth.appUrl, { owner: identity.owner, agent: identity.agent, ownerSlug: names?.organizationSlug, agentSlug: names?.agentSlug }, id);
}

export async function askApproval(deps: McpDeps, identity: McpIdentity, request: ApprovalRequest, now: number): Promise<RequestedApproval & { link: string }> {
  const [asked, linkOf] = await Promise.all([requested(deps, identity, request, now), approvalLinks(deps, identity)]);
  if (!isMemberIdentity(identity) && !asked.created) deps.approvalWatch.notify(identity.agent);
  return { ...asked, link: linkOf(asked.id) };
}

export const redeemApproval = (deps: McpDeps, identity: McpIdentity, id: string, request: ApprovalRequest, now: number): ReturnType<McpDeps['approvals']['redeem']> =>
  deps.approvals.redeem(approvalOwner(identity), id, request, now);

async function audienceOf(deps: McpDeps, { owner, agent }: { owner: string; agent: string }, grant: GrantItem, askers: string[] | null): Promise<{ audience?: string[] }> {
  if (askers !== null) return { audience: askers };
  const audience = await deps.people.audience(owner, agent, grant);
  return audience === null ? {} : { audience };
}

export function announceAsk(deps: McpDeps, identity: McpIdentity, id: string, item: () => Promise<AskedItem>, grant: GrantItem, askers: string[] | null): void {
  const wake = (): void => {
    if (!isMemberIdentity(identity)) deps.approvalWatch.notify(identity.agent);
  };
  if (askers?.length === 0) {
    log.info({ ...callerTag(identity), approval: id }, 'push: a chat asked for this approval but Metro could not tell who, so no phone is notified');
    wake();
    return;
  }
  const tell = async (): Promise<void> => {
    try {
      const asked = { id, ...(await item()) };
      if (isMemberIdentity(identity)) await deps.push.personAsked({ ...asked, owner: identity.owner, user: identity.user });
      else await deps.push.asked({ ...asked, owner: identity.owner, agent: identity.agent, ...(await audienceOf(deps, identity, grant, askers)) });
    } finally {
      wake();
    }
  };
  tell().catch((err: unknown) => {
    log.warn({ ...callerTag(identity), approval: id, err: failureText(err) }, 'push: approval notification not queued');
  });
}
