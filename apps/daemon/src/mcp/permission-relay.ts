import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { z } from 'zod';
import type { InboundRelay } from '../channels/inbound.js';
import { log } from '@metro-labs/core/log';
import { Line } from '@metro-labs/core/lines';
import { SAY_TOOL_RE, type ApprovalSay } from '@metro-labs/http/mcp-server-protocol';
import { sayInConnectorChat } from '../mcp-server/link.js';
import { cancelPrompt, holdPrompt, type Answered, type Behavior, type TellChat } from '../approvals/pending.js';
import { accountFromLine, lineReceives } from '../agents/map.js';
import { policyFor } from '../policy/policy.js';
import { metroCall } from './ctx.js';
import { promptNotice } from './permission-prompt.js';

const PermissionRequestSchema = z.object({
  method: z.literal('notifications/claude/channel/permission_request'),
  params: z.object({
    request_id: z.string(),
    tool_name: z.string(),
    description: z.string(),
    input_preview: z.string(),
  }),
});

type PermissionRequest = z.infer<typeof PermissionRequestSchema>;

const trainOf = (line: string): string => line.split('/')[2] ?? '';

export function linePosts(line: string): boolean {
  const target = accountFromLine(line);
  return target === undefined || policyFor({ kind: 'channel', station: target.station, account: target.accountId }, { name: 'send', group: 'write' }) !== 'deny';
}

export async function metroSend(line: string, text: string): Promise<void> {
  if (!linePosts(line)) {
    log.info({ station: trainOf(line) }, 'approvals: the owner blocks sending on this channel, so Metro posts nothing there');
    return;
  }
  await metroCall(trainOf(line), 'send', { line, text });
}

const ANSWERED: Record<Answered, string> = { approved: 'Approved on the page.', denied: 'Denied on the page.', expired: 'Expired, denied.' };

async function post(line: string, notice: { id: string; say: ApprovalSay; tool?: string }, text: string): Promise<void> {
  const chat = Line.parseConnectorChat(line);
  if (chat === null) await metroSend(line, text);
  else await sayInConnectorChat({ ...notice, connector: chat.connectorId, chat: chat.chat });
}

export function postAsk(line: string, id: string, tool: string, text: string): Promise<void> {
  const name = tool.replace(/^mcp__metro__/, '');
  return post(line, { id, say: 'asked', ...(SAY_TOOL_RE.test(name) ? { tool: name } : {}) }, text);
}

export const chatTeller = (id: string, line: string | undefined): TellChat | undefined =>
  line === undefined ? undefined : (answered) => post(line, { id, say: answered }, ANSWERED[answered]);

export interface PermissionRelayDeps {
  mcp: Server;
  relay: InboundRelay;
  inScope: (line: string) => boolean;
  live: () => boolean;
  log: (...a: unknown[]) => void;
}

export type PromptLineDeps = Pick<PermissionRelayDeps, 'relay' | 'inScope' | 'live' | 'log'>;

export function relayLine(deps: PromptLineDeps, requestId: string): string | undefined {
  if (!deps.live()) {
    deps.log('permission_request: live events are off, so no link is posted in chat; it waits on metro.box', requestId);
    return undefined;
  }
  const line = deps.relay.knownLine;
  if (!line) {
    deps.log('permission_request: no known chat, so no link is posted; it waits on metro.box', requestId);
    return undefined;
  }
  if (!deps.inScope(line)) {
    deps.log('permission_request: the known chat is outside the agent scope, so no link is posted; it waits on metro.box', requestId);
    return undefined;
  }
  if (!lineReceives(line)) {
    deps.log('permission_request: the known chat does not receive messages now, so no link is posted; it waits on metro.box', requestId);
    return undefined;
  }
  if (!linePosts(line)) {
    deps.log('permission_request: the owner blocks sending on the known chat, so no link is posted; it waits on metro.box', requestId);
    return undefined;
  }
  return line;
}

export function registerPermissionRelay(deps: PermissionRelayDeps): void {
  const { mcp, log } = deps;
  mcp.setNotificationHandler(z.object({ method: z.literal('notifications/metro/permission_cancel'), params: z.object({ request_id: z.string() }) }), (notice) => {
    cancelPrompt(notice.params.request_id, mcp);
  });
  const answer = (requestId: string) => async (behavior: Behavior): Promise<void> => {
    await mcp.notification({ method: 'notifications/claude/channel/permission', params: { request_id: requestId, behavior } });
  };
  mcp.setNotificationHandler(PermissionRequestSchema as never, async (n: PermissionRequest) => {
    const { params } = n;
    const line = relayLine(deps, params.request_id);
    const held = holdPrompt(
      {
        requestId: params.request_id,
        tool: params.tool_name,
        description: params.description,
        preview: params.input_preview,
        line,
        at: Date.now(),
      },
      mcp,
      answer(params.request_id),
      chatTeller(params.request_id, line),
    );
    if (!held) {
      await answer(params.request_id)('deny');
      return;
    }
    if (line === undefined) return;
    try {
      await postAsk(line, params.request_id, params.tool_name, promptNotice(params));
    } catch (e) {
      log('relay send failed', e);
    }
  });
}
