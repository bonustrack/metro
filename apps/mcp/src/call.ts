import { log } from '@metro-labs/core/log';
import { failureText } from '@metro-labs/connectors/db/errors';
import { validConnectorToolName } from '@metro-labs/http/connector-policy';
import { approvalsMeta, splitMcpTool, type McpCall } from '@metro-labs/http/mcp-server-protocol';
import { toolTitleOf, type RemoteTool } from '@metro-labs/http/connector-tools';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import type { DeliveryIdentity } from '@metro-labs/connectors/db/connector-delivery';
import { agentConnectors, connectorsSentence, visibleConnectors, type AgentConnector } from './catalog.js';
import { withCredential } from './credential.js';
import type { McpDeps } from './deps.js';
import { argsDigest } from '@metro-labs/http/args-digest';
import { approvalLink } from '@metro-labs/http/approval-rules';
import { CallError } from './errors.js';
import { connectorListing, failureOf, groupsOf } from './listing.js';
import { previewOf } from './preview.js';
import { closestNames } from './search.js';
import type { ToolGroup } from './policy.js';
import { textBlock, type ToolResult } from './tool-result.js';
import { approvalPlace } from './tools.js';
import type { ApprovalPlace } from '@metro-labs/http/mcp-server-tools';
import { callVendorTool } from './vendor.js';

interface Outcome {
  blocks: Record<string, unknown>[];
  failed: boolean;
  outcome: string;
  approval?: string;
}

interface Target {
  connector: AgentConnector;
  tool: string;
  name: string;
}

interface CallContext {
  deps: McpDeps;
  identity: DeliveryIdentity;
  connectors: AgentConnector[];
  askers: string[] | null;
}

const AGAIN = (id: string): string => `call tool_call again with the same tool and arguments and "approval": "${id}". An approval works once, within 10 minutes of the answer.`;

function needsApprovalText(name: string, id: string, place: ApprovalPlace, link: string): string {
  const waits = `The owner must approve ${name} with these arguments first (approval ${id}). It waits on metro.box, where a member of the organization answers it: ${link}`;
  if (place !== 'session') return `${waits} Tell the person what is waiting and give them that link. Once it is approved, ${AGAIN(id)}`;
  return `${waits} Metro posts that link in the chat the request came from: do not post it there again, and send no message only to say it waits. Give the link only to someone outside that chat, or when no chat asked for the work. When you are told "Approved: ${name} (${id})", ${AGAIN(id)} Do not ask the owner to approve it in the terminal.`;
}

const SUGGESTIONS = 3;

async function usableNames(ctx: CallContext, within: AgentConnector | undefined): Promise<string[]> {
  const pool = within === undefined ? visibleConnectors(ctx.connectors) : [within];
  const lists = await Promise.all(
    pool.map(async (connector) => {
      const { tools } = await connectorListing(ctx.deps, ctx.identity, connector, { waitMs: 0 });
      const groups = groupsOf(tools);
      return tools.filter((tool) => connector.access.decide(tool.name, groups) !== 'deny').map((tool) => `${connector.key}.${tool.name}`);
    }),
  );
  return lists.flat();
}

async function notFound(ctx: CallContext, wanted: string, reason: string, within?: AgentConnector): Promise<CallError> {
  const closest = closestNames(wanted, await usableNames(ctx, within), SUGGESTIONS);
  const hint = closest.length === 0 ? '' : ` Closest: ${closest.join(', ')}.`;
  return new CallError('not_found', `${reason}${hint} Run tool_search first.`);
}

async function targetOf(ctx: CallContext, call: McpCall): Promise<Target> {
  const split = splitMcpTool(call.tool);
  const connector = ctx.connectors.find((candidate) => candidate.key === split?.connector);
  if (split === null || connector === undefined) throw await notFound(ctx, call.tool, `No connector named "${split?.connector ?? call.tool}" is assigned to this agent. ${connectorsSentence(ctx.connectors)}`);
  if (!validConnectorToolName(split.tool)) throw await notFound(ctx, call.tool, `${connector.key} has no tool named ${split.tool}.`, connector);
  return { connector, tool: split.tool, name: call.tool };
}

async function toolsFor(ctx: CallContext, target: Target): Promise<RemoteTool[] | null> {
  const { connector, tool } = target;
  let listing = await connectorListing(ctx.deps, ctx.identity, connector, connector.access.needsGroup(tool) ? { fresh: true } : { waitMs: 0 });
  if (listing.status === 'ok' && !listing.tools.some((known) => known.name === tool)) listing = await connectorListing(ctx.deps, ctx.identity, connector, { fresh: true });
  return listing.status === 'ok' ? listing.tools : null;
}

async function groupsFor(ctx: CallContext, target: Target): Promise<Record<string, ToolGroup>> {
  const tools = await toolsFor(ctx, target);
  if (tools === null) return {};
  if (!tools.some((tool) => tool.name === target.tool)) throw await notFound(ctx, target.name, `${target.connector.key} has no tool named ${target.tool}.`, target.connector);
  return groupsOf(tools);
}

function announce(ctx: CallContext, target: Target, id: string): void {
  if (ctx.askers?.length === 0) {
    log.info({ agent: ctx.identity.agent, approval: id }, 'push: a chat asked for this approval but Metro could not tell who, so no phone is notified');
    return;
  }
  const tell = async (): Promise<void> => {
    const { tools } = await connectorListing(ctx.deps, ctx.identity, target.connector, { waitMs: 0 });
    const known = tools.find((tool) => tool.name === target.tool);
    const title = known === undefined || known.title === '' ? toolTitleOf(target.tool) : known.title;
    await ctx.deps.push.asked({ id, owner: ctx.identity.owner, agent: ctx.identity.agent, tool: title, connector: target.connector.name, ...(ctx.askers === null ? {} : { audience: ctx.askers }) });
  };
  tell().catch((err: unknown) => {
    log.warn({ agent: ctx.identity.agent, approval: id, err: failureText(err) }, 'push: approval notification not queued');
  });
}

export async function linkFor(deps: McpDeps, identity: DeliveryIdentity, id: string): Promise<string> {
  const names = await deps.names(identity.owner, identity.agent).catch((err: unknown) => {
    log.warn({ agent: identity.agent, err: failureText(err) }, 'mcp: the slugs could not be read, so the approval link names the ids');
    return null;
  });
  return approvalLink(deps.oauth.appUrl, { owner: identity.owner, agent: identity.agent, ownerSlug: names?.organizationSlug, agentSlug: names?.agentSlug }, id);
}

async function approved(ctx: CallContext, target: Target, call: McpCall): Promise<void> {
  const { deps, identity } = ctx;
  const request = { connector: target.connector.id, tool: target.tool, digest: argsDigest(call.arguments), preview: previewOf(call.arguments), ...(isTokenIdentity(identity) ? { token: identity.tokenId } : {}) };
  const now = deps.now();
  if (call.approval !== undefined) {
    const redeemed = await deps.approvals.redeem(identity, call.approval, request, now);
    if (redeemed === 'used') return;
    if (redeemed === 'denied') throw new CallError('denied', `The owner denied this call (approval ${call.approval}). Do not repeat it.`);
  }
  const { id, created } = await deps.approvals.request(identity, request, now);
  deps.waiters.notify(identity.agent);
  if (created) announce(ctx, target, id);
  throw new CallError('needs_approval', needsApprovalText(target.name, id, approvalPlace(identity), await linkFor(deps, identity, id)), id);
}

async function gate(ctx: CallContext, target: Target, call: McpCall): Promise<void> {
  const blocked = (): CallError => new CallError('blocked', `Blocked by the owner's policy for ${target.connector.key} (${target.tool}).`);
  if (target.connector.access.blocked) throw blocked();
  const decision = target.connector.access.decide(target.tool, await groupsFor(ctx, target));
  if (decision === 'deny') throw blocked();
  if (decision === 'ask') await approved(ctx, target, call);
}

async function run(ctx: CallContext, target: Target, call: McpCall): Promise<Outcome> {
  const answer = await withCredential(ctx.deps, ctx.identity, target.connector.id, (vendor) => callVendorTool(vendor, target.tool, call.arguments, ctx.deps.callFetch));
  const blocks = answer.content.length > 0 || answer.structuredContent === undefined ? answer.content : [textBlock(JSON.stringify(answer.structuredContent))];
  return { blocks, failed: answer.isError, outcome: answer.isError ? 'vendor_error' : 'ok' };
}

function remember(ctx: CallContext, call: McpCall, outcome: string, started: number, at: number): void {
  const named = splitMcpTool(call.tool);
  const connector = ctx.connectors.find((candidate) => candidate.key === named?.connector);
  ctx.deps.calls.record(ctx.identity, { connector: connector?.id ?? null, connectorKey: named?.connector ?? '', connectorName: connector?.name ?? null, tool: named?.tool ?? call.tool, outcome, ms: at - started, at });
}

async function runCall(ctx: CallContext, call: McpCall, index: number): Promise<Outcome> {
  const started = ctx.deps.now();
  const header = textBlock(`[${String(index)}] ${call.tool}`);
  let target: Target | undefined;
  let result: Outcome;
  try {
    target = await targetOf(ctx, call);
    await gate(ctx, target, call);
    result = await run(ctx, target, call);
  } catch (err) {
    const failure = failureOf(err, target?.connector.name ?? call.tool);
    result = { blocks: [textBlock(`${failure.code}: ${failure.message}`)], failed: true, outcome: failure.code, ...(failure.approval === undefined ? {} : { approval: failure.approval }) };
  }
  const ended = ctx.deps.now();
  log.info({ agent: ctx.identity.agent, connector: target?.connector.id ?? null, tool: target?.tool ?? call.tool, outcome: result.outcome, ms: ended - started }, 'mcp: call');
  remember(ctx, call, result.outcome, started, ended);
  return { ...result, blocks: [header, ...result.blocks] };
}

export async function callTools(deps: McpDeps, identity: DeliveryIdentity, calls: McpCall[], askers: string[] | null): Promise<ToolResult> {
  const ctx: CallContext = { deps, identity, connectors: await agentConnectors(deps, identity), askers };
  const outcomes = await Promise.all(calls.map((call, i) => runCall(ctx, call, i + 1)));
  const content = outcomes.flatMap((outcome) => outcome.blocks);
  const meta = approvalsMeta(outcomes.flatMap((outcome) => (outcome.approval === undefined ? [] : [outcome.approval])));
  return outcomes.every((outcome) => outcome.failed) ? { content, isError: true, _meta: meta } : { content, _meta: meta };
}
