import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishEvent } from '@metro-labs/core/events';
import { Line } from '@metro-labs/core/lines';
import { setKeyMap } from '../src/agents/keys.ts';
import { setSoleAgent } from '../src/agents/load.ts';
import { setApprovalAgent } from '../src/approvals/link.ts';
import { forgetAllPrompts, pendingPrompts } from '../src/approvals/pending.ts';
import { makeEmit } from '../src/channels/emit.ts';
import { forgetLastChat, setLastChatFile } from '../src/channels/last-chat.ts';
import { newAgentKey, saveAgentKey } from '../src/connectors/agent-key.ts';
import { createMetroMcp } from '../src/mcp/index.ts';
import { forgetServerApprovals, holdServerApproval } from '../src/mcp/server-approvals.ts';
import { forgetAnnounced, setAnnouncedFile } from '../src/mcp-server/announced.ts';
import { stopMcpServer, watchMcpServer } from '../src/mcp-server/link.ts';
import { approvalsCall, type PageAnswer } from './approvals-call.ts';
import { keepEnv } from './env.ts';
import { bootDaemon, type Daemon } from './http-harness.ts';
import { chatEventOn, CONNECTOR_ID, initSession, mcpHeaders, openGet, type GetStream } from './mcp-probe.ts';
import { AGENT, approval, fakeMcpServer, FAST, OWNER, type FakeMcpServer } from './mcp-server-fixture.ts';
import { serve, type Served } from './serve.ts';
import { waitFor } from './wait.ts';

export const LINE = String(Line.connectorChat(AGENT, CONNECTOR_ID, '-100777'));
export const OTHER_LINE = String(Line.connectorChat(AGENT, CONNECTOR_ID, '-100888'));
export const FOREIGN_LINE = String(Line.connectorChat('agent000002', CONNECTOR_ID, '-100777'));

const TOKEN = 'mk_chats_rig';

const chatOf = (line: string): string | undefined => Line.parseConnectorChat(line)?.chat;

export const asked = (id: string, line = LINE, tool?: string): Record<string, unknown> =>
  ({ id, say: 'asked', ...(tool === undefined ? {} : { tool }), connector: CONNECTOR_ID, chat: chatOf(line) });

export const told = (id: string, say: 'approved' | 'denied' | 'expired', line = LINE): Record<string, unknown> =>
  ({ id, say, connector: CONNECTOR_ID, chat: chatOf(line) });

type Handler = Awaited<ReturnType<typeof createMetroMcp>>;

export class ChatsRig {
  readonly dir = mkdtempSync(join(tmpdir(), 'metro-chats-'));
  readonly lastChatFile = join(this.dir, 'last-chat.json');
  readonly announcedFile = join(this.dir, 'mcp-approvals.json');
  private readonly restoreEnv = keepEnv('METRO_AGENTS_DIR');
  private readonly served: Served[] = [];
  private handler: Handler | undefined;
  private stream: GetStream | undefined;
  private sessionId = '';
  private url = '';
  private page: Daemon | undefined;
  private mcpServer: FakeMcpServer | undefined;

  get fake(): FakeMcpServer {
    if (this.mcpServer === undefined) throw new Error('the rig is not started');
    return this.mcpServer;
  }

  async start(): Promise<void> {
    process.env.METRO_AGENTS_DIR = this.dir;
    forgetAllPrompts();
    setKeyMap([{ key: TOKEN, agentId: AGENT }]);
    setSoleAgent({ id: AGENT, name: 'Andy' });
    setApprovalAgent(() => ({ owner: OWNER, agent: AGENT }));
    const mcp = await serve((req, res) => {
      this.handler?.httpHandler(req, res).catch(() => undefined);
    });
    this.served.push(mcp);
    this.url = `${mcp.base}/mcp?token=${TOKEN}`;
    this.page = await bootDaemon({});
    this.mcpServer = await fakeMcpServer();
    const key = newAgentKey();
    saveAgentKey(key, { server: AGENT, organization: OWNER, at: new Date().toISOString() }, this.dir);
    this.fake.signers.add(key.signingKey);
    await this.restart();
  }

  async restart(): Promise<void> {
    await this.stream?.stop();
    forgetLastChat();
    setLastChatFile(this.lastChatFile);
    this.handler = await createMetroMcp({ publish: makeEmit() });
    this.handler.startInbound();
    this.sessionId = await initSession(this.url);
    this.stream = await openGet(this.url, this.sessionId);
  }

  link(): void {
    watchMcpServer({ owner: () => OWNER, hold: holdServerApproval, timing: FAST }, { METRO_MCP_SERVER_URL: this.fake.base });
  }

  async unlink(): Promise<void> {
    await stopMcpServer();
    forgetAllPrompts();
    forgetServerApprovals();
    forgetAnnounced();
  }

  reset(): void {
    this.fake.seen = [];
    this.fake.pending = [];
    this.fake.answers = [];
    this.fake.reply = null;
    setAnnouncedFile(this.announcedFile);
    this.link();
  }

  async stop(): Promise<void> {
    await this.unlink();
    await this.stream?.stop();
    await this.page?.close();
    await this.fake.close();
    for (const server of this.served) await server.close();
    setKeyMap([]);
    setSoleAgent(null);
    setApprovalAgent(() => ({ owner: null, agent: null }));
    forgetLastChat();
    this.restoreEnv();
    rmSync(this.dir, { recursive: true, force: true });
  }

  raw(): string {
    return this.stream?.raw() ?? '';
  }

  says(): Record<string, unknown>[] {
    return this.fake.seen.filter((seen) => seen.path === '/v1/approvals/say').map((seen) => seen.body);
  }

  live(on: boolean): void {
    this.handler?.setLiveEvents(on);
  }

  async chat(line: string, text: string): Promise<void> {
    publishEvent(chatEventOn(line, text));
    await waitFor(() => this.raw().includes(text));
  }

  async arrives(id: string, over: Parameters<typeof approval>[1] = {}): Promise<void> {
    this.fake.pending.push(approval(id, over));
    await waitFor(() => pendingPrompts().some((prompt) => prompt.requestId === id));
  }

  async ask(requestId: string, input: Record<string, unknown>, tool = 'Bash'): Promise<string | undefined> {
    await this.post({ method: 'notifications/claude/channel/permission_request', params: { request_id: requestId, tool_name: tool, description: 'Run a command', input_preview: JSON.stringify(input) } });
    await waitFor(() => pendingPrompts().some((prompt) => prompt.requestId === requestId));
    return pendingPrompts().find((prompt) => prompt.requestId === requestId)?.line;
  }

  async post(message: Record<string, unknown>): Promise<string> {
    const res = await fetch(this.url, { method: 'POST', headers: mcpHeaders(this.sessionId), body: JSON.stringify({ jsonrpc: '2.0', ...message }) });
    return res.text();
  }

  pageCall(method: string, path: string, body?: unknown, as?: string): Promise<PageAnswer> {
    return approvalsCall(this.page, method, path, body, as);
  }

  async answer(id: string, decision: 'allow' | 'deny', as?: string): Promise<number> {
    return (await this.pageCall('POST', `/${id}`, { decision }, as)).status;
  }
}
