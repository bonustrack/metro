import { oneLine } from '@metro-labs/core/approval-fields';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import type { ApprovalSay, McpSay } from '@metro-labs/http/mcp-server-protocol';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { failureText } from '@metro-labs/connectors/db/errors';
import { approvalLinks } from './asks.js';
import type { AgentConnector } from './catalog.js';
import { withCredential } from './credential.js';
import type { McpDeps } from './deps.js';
import { connectorAccess, type ConnectorAccess } from './policy.js';
import { callVendorTool } from './vendor.js';

const SEND_TOOL = 'send';
const NAME_MAX = 60;

const ANSWERED: Record<Exclude<ApprovalSay, 'asked'>, string> = { approved: 'Approved on the page.', denied: 'Denied on the page.', expired: 'Expired, denied.' };

const sendBlocked = (access: ConnectorAccess): boolean => access.decide(SEND_TOOL, {}) === 'deny';

export async function canSayIn(deps: Pick<McpDeps, 'toolLists'>, { id, access }: Pick<AgentConnector, 'id' | 'access'>): Promise<boolean> {
  if (sendBlocked(access)) return false;
  const { tools } = await deps.toolLists.read(id);
  return tools === null || tools.some((tool) => tool.name === SEND_TOOL);
}

async function agentName(deps: McpDeps, identity: AgentKeyRow): Promise<string> {
  const names = await deps.names(identity.owner, identity.agent).catch((err: unknown) => {
    log.warn({ agent: identity.agent, err: failureText(err) }, 'mcp: the agent name could not be read for a chat notice');
    return null;
  });
  const name = oneLine(names?.agentName ?? '').slice(0, NAME_MAX);
  return name === '' ? 'the agent' : name;
}

async function textOf(deps: McpDeps, identity: AgentKeyRow, notice: McpSay): Promise<string> {
  if (notice.say !== 'asked') return ANSWERED[notice.say];
  const [name, linkOf] = await Promise.all([agentName(deps, identity), approvalLinks(deps, identity)]);
  return `Approval needed: ${name} wants to run ${notice.tool ?? 'a tool'}.\nApprove or deny it on metro.box: ${linkOf(notice.id)}`;
}

export async function sayInChat(deps: McpDeps, identity: AgentKeyRow, notice: McpSay): Promise<void> {
  const assigned = (await deps.store.assigned(identity)).find((row) => row.connector.id === notice.connector);
  if (assigned === undefined) throw new ApiError('That connector is not assigned to this agent.', 404);
  if (sendBlocked(connectorAccess(assigned))) throw new ApiError('Sending is blocked on that connector for this agent.', 409);
  if (((await deps.events.assignments(identity)).find((held) => held.id === notice.connector)?.events ?? []).length === 0) throw new ApiError('That connector sends this agent no events.', 409);
  const text = await textOf(deps, identity, notice);
  const answer = await withCredential(deps, identity, notice.connector, (vendor) => callVendorTool(vendor, SEND_TOOL, { chat_id: notice.chat, text }, deps.callFetch), assigned.connector);
  if (answer.isError) throw new ApiError('The connector did not take the message.', 503);
  log.info({ agent: identity.agent, connector: notice.connector, id: notice.id, say: notice.say }, 'mcp: an approval notice was posted in a connector chat');
}
