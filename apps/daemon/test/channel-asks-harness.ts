import { randomUUID } from 'node:crypto';
import { publishEvent } from '@metro-labs/core/events';
import { CHAT_MCP_HEADER } from '@metro-labs/core/chat';
import { createMetroMcp } from '../src/mcp/index.ts';
import { forgetChannelAsks } from '../src/mcp/channel-asks.ts';
import { setKeyMap } from '../src/agents/keys.ts';
import { setAgentMap, setAllowlistMap, setDisabledAccounts } from '../src/agents/map.ts';
import { setTrainCallBackend } from '../src/stations/train-call.ts';
import { forgetAllPrompts } from '../src/approvals/pending.ts';
import { setApprovalAgent } from '../src/approvals/link.ts';
import { setPolicies } from '../src/policy/policy.ts';
import { makeEmit } from '../src/routes/http.ts';
import { bootDaemon, type Daemon } from './http-harness.ts';
import { approvalIdIn } from './approval-id.ts';
import { auth, authAs, TEST_OWNER } from './identity-helper.ts';
import { noteChatCall } from '../src/mcp-server/chat-askers.ts';
import { mcpHeaders, msgOn, openGet, postInitialize, RUNNER, type GetStream } from './mcp-probe.ts';
import { serve, type Served } from './serve.ts';
import { waitFor } from './wait.ts';

export const AGENT = 'agent000001';
export const TG = 'tb000000001';
export const WA = 'wa000000001';
export const LINE = `metro://telegram-bot/${TG}/-100777`;
export const OTHER_LINE = `metro://telegram-bot/${TG}/-100888`;
export const OWNER = `metro://telegram-bot/${TG}/user/111`;
export const MEMBER = `metro://telegram-bot/${TG}/user/222`;
export const STRANGER = `metro://telegram-bot/${TG}/user/999`;
export const ORG = 'org_01ASKSOWNER000000';
export const ROW = 'row00000001';
export const TARGET = { kind: 'channel', station: 'telegram-bot', account: TG } as const;
const CHAT_SESSION = 'c7a1f0de-2b3c-4d5e-8f90-a1b2c3d4e5f6';
export const OTHER_TARGET = { kind: 'channel', station: 'whatsapp', account: WA } as const;

export interface TrainCall {
  train: string;
  action: string;
  args: Record<string, unknown>;
}

export interface ToolAnswer {
  text: string;
  isError: boolean;
}

export interface PageAnswer {
  status: number;
  body: Record<string, unknown>;
}

export interface PageApproval {
  id: string;
  tool: string;
  description: string;
  preview: string;
  line: string | null;
  requestedAt: string;
}

interface ChatOptions {
  verified?: boolean;
  station?: string;
}

export const idIn = (answer: ToolAnswer): string => approvalIdIn(answer.text);

export const linkOf = (id: string): string => `https://metro.box/#/${ORG}/${ROW}/approvals/${id}`;

export const noticeOf = (id: string, tool = 'send', station = 'telegram-bot'): string =>
  `Approval needed: Andy wants to run ${tool} on ${station}.\nApprove or deny it on metro.box: ${linkOf(id)}`;

export async function approvalsCall(page: Daemon | undefined, method: string, path: string, body?: unknown, as?: string, role: 'admin' | 'member' = 'member'): Promise<PageAnswer> {
  if (page === undefined) throw new Error('no page daemon');
  const res = await fetch(`${page.base}/api/approvals${path}`, {
    method,
    headers: { authorization: as === undefined ? await auth(TEST_OWNER, role) : await authAs(TEST_OWNER, as, role), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

export class AsksHarness {
  calls: TrainCall[] = [];
  private server: Served | undefined;
  private page: Daemon | undefined;
  private stream: GetStream | undefined;
  private url = '';
  private sessionId = '';
  private handler: Awaited<ReturnType<typeof createMetroMcp>> | undefined;

  constructor(private readonly token: string) {}

  async start(): Promise<void> {
    forgetAllPrompts();
    forgetChannelAsks();
    setApprovalAgent(() => ({ owner: ORG, agent: ROW }));
    setKeyMap([{ key: this.token, agentId: AGENT }]);
    setAgentMap({ [`telegram-bot/${TG}`]: AGENT, [`whatsapp/${WA}`]: AGENT }, { [AGENT]: 'Andy' });
    setAllowlistMap({ [`telegram-bot/${TG}`]: ['111', '222'], [`whatsapp/${WA}`]: ['41790000000@s.whatsapp.net'] });
    const handler = await createMetroMcp({ publish: makeEmit() });
    this.handler = handler;
    handler.startInbound();
    this.server = await serve((req, res) => {
      handler.httpHandler(req, res).catch(() => undefined);
    });
    this.url = `${this.server.base}/mcp?token=${this.token}`;
    this.page = await bootDaemon({});
    await this.initialize();
  }

  async initialize(client = RUNNER): Promise<void> {
    await this.stream?.stop();
    const res = await postInitialize(this.url, client);
    const sessionId = res.headers.get('mcp-session-id');
    await res.body?.cancel();
    if (!sessionId) throw new Error('no session id from initialize');
    this.sessionId = sessionId;
    await this.notify('notifications/initialized', {});
    this.stream = await openGet(this.url, this.sessionId);
    const hello = `hello agent ${randomUUID()}`;
    this.chat(LINE, OWNER, hello);
    await waitFor(() => this.raw().includes(hello));
  }

  reset(): void {
    this.calls = [];
    forgetAllPrompts();
    forgetChannelAsks();
    setDisabledAccounts(new Set());
    setPolicies('channel', [[TARGET, { write: 'ask' }]]);
    setTrainCallBackend((train, action, args) => {
      this.calls.push({ train, action, args: args as Record<string, unknown> });
      return Promise.resolve({ result: { messageId: `m-${String(this.calls.length)}` } });
    });
  }

  async stop(): Promise<void> {
    await this.stream?.stop();
    await this.page?.close();
    await this.server?.close();
    setKeyMap([]);
    setAgentMap({}, {});
    setAllowlistMap({});
    setDisabledAccounts(new Set());
    setPolicies('channel', []);
    forgetAllPrompts();
    forgetChannelAsks();
    setApprovalAgent(() => ({ owner: null, agent: null }));
  }

  raw(): string {
    return this.stream?.raw() ?? '';
  }

  setLive(on: boolean): void {
    this.handler?.setLiveEvents(on);
  }

  chat(line: string, from: string, text: string, options: ChatOptions = {}): void {
    publishEvent(msgOn(line, text, from, options.verified === undefined ? {} : { senderVerified: options.verified }));
  }

  private headers(): Record<string, string> {
    return mcpHeaders(this.sessionId);
  }

  async rpc(method: string, params: Record<string, unknown>, headers = this.headers()): Promise<Record<string, unknown>> {
    const res = await fetch(this.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params }) });
    const raw = await res.text();
    const json = raw.trimStart().startsWith('{') ? raw : (raw.split('\n').find((line) => line.startsWith('data: ')) ?? '').slice(6);
    return (JSON.parse(json) as { result: Record<string, unknown> }).result;
  }

  async notify(method: string, params: Record<string, unknown>): Promise<void> {
    const res = await fetch(this.url, { method: 'POST', headers: this.headers(), body: JSON.stringify({ jsonrpc: '2.0', method, params }) });
    await res.body?.cancel();
  }

  async tool(name: string, args: Record<string, unknown>, chat: boolean | string = false): Promise<ToolAnswer> {
    const headers = chat !== false ? { ...this.headers(), 'mcp-session-id': CHAT_SESSION, [CHAT_MCP_HEADER]: '1' } : this.headers();
    const toolUse = `toolu_${randomUUID().replaceAll('-', '')}`;
    if (typeof chat === 'string') noteChatCall(toolUse, [chat]);
    const meta = typeof chat === 'string' ? { _meta: { 'claudecode/toolUseId': toolUse } } : {};
    const result = await this.rpc('tools/call', { name, arguments: args, ...meta }, headers);
    const content = result.content as { text: string }[];
    return { text: content.map((part) => part.text).join('\n'), isError: result.isError === true };
  }

  send(args: Record<string, unknown>): Promise<ToolAnswer> {
    return this.tool('send', args);
  }

  sends(): TrainCall[] {
    return this.calls.filter((call) => call.action === 'send');
  }

  posted(text: string): TrainCall[] {
    return this.sends().filter((call) => call.args.text === text);
  }

  questions(): TrainCall[] {
    return this.sends().filter((call) => String(call.args.text).startsWith('Approval needed:'));
  }

  pageCall(method: string, path = '', body?: unknown, as?: string, role: 'admin' | 'member' = 'member'): Promise<PageAnswer> {
    return approvalsCall(this.page, method, path, body, as, role);
  }

  async listed(as?: string, role: 'admin' | 'member' = 'member'): Promise<PageApproval[]> {
    return (await this.pageCall('GET', '', undefined, as, role)).body.approvals as PageApproval[];
  }

  async answerOnPage(id: string, decision: 'allow' | 'deny', as?: string, role: 'admin' | 'member' = 'member'): Promise<number> {
    return (await this.pageCall('POST', `/${id}`, { decision }, as, role)).status;
  }

  async told(text: string): Promise<boolean> {
    await waitFor(() => this.raw().includes(text));
    return this.raw().includes(text);
  }
}
