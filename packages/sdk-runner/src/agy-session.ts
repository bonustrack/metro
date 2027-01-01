import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { basename } from 'node:path';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CHAT_ERROR_MAX, clip, type ChatEffort, type ChatModel } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { AGY_SESSION, agySessionOf, sessionIdOf } from '@metro-labs/core/session-paths';
import { Acp } from './agy-acp.js';
import { brainFolder, chatFolder, generatedImage, sendImage } from './agy-files.js';
import { AgyReply } from './agy-parts.js';
import { acpBlocks, levelOf, metroServer, rulesText, usageOf, type AcpBlock, type McpServer } from './agy-prompt.js';
import { agyToolOf, allowedCall, calledTool, IMAGE_TOOL, permissionAnswer, sharedByCall, type AgyTool } from './agy-tools.js';
import { computerImages, type ImageReader } from './chat-files.js';
import { historyText, missedText, type Earlier } from './chat-history.js';
import { shareIn, type SessionLine } from './chat-lines.js';
import { chatMetro, type ChatMetro, type OpenMetro } from './chat-metro.js';
import { NO_ANSWER, NUDGE, type Outcome } from './chat-reply.js';
import { dropPending, turnContent, type ChatRequest, type TurnRequest } from './chat-request.js';
import { personLoader, skillLoader, type SkillLoader } from './chat-skill-load.js';
import type { RunnerConfig } from './config.js';
import { sessionMemory } from './memory.js';
import { PrivateHome } from './private-home.js';

const START_MS = 60_000;
const SET_MS = 15_000;
const ENDED_EARLY = 'The agent stopped before it finished this reply.';
const REFUSED = 'The model refused to answer this message.';
const DONE: Outcome = { state: 'done', error: null };
const STOPPED: Outcome = { state: 'stopped', error: null };
const CLIENT = { fs: { readTextFile: false, writeTextFile: false }, terminal: false };

export interface AgyConfig extends RunnerConfig {
  pick: ChatModel;
  effort: ChatEffort | null;
  home: string;
}

export interface AgyDeps {
  start: (cwd: string, secret: PrivateHome | null) => ChildProcessWithoutNullStreams;
  memory?: (cfg: RunnerConfig) => Promise<string>;
  loader?: SkillLoader;
  openMetro?: OpenMetro;
}

type Params = Record<string, unknown>;

const failed = (err: unknown): Outcome => ({ state: 'error', error: clip(errMsg(err), CHAT_ERROR_MAX) });

export class AgySession {
  private acp: Acp | null = null;
  private id: string | null = null;
  private fresh = false;
  private history: Earlier | undefined;
  private missed: Earlier | undefined;
  private rules = '';
  private model: string | null = null;
  private level: string | null = null;
  private asking: AgyReply | null = null;
  private closed = false;
  private ending = false;
  private ephemeral = false;
  private secret: PrivateHome | null = null;
  private stream: string | undefined;
  private metro: Promise<ChatMetro> | null = null;
  private load: SkillLoader = () => Promise.resolve(null);
  private readonly pending: TurnRequest[] = [];
  private readonly calls = new Map<string, { call: AgyTool; at: number }>();
  private readonly shared = new Set<string>();
  private finished: () => void = () => undefined;
  private readonly over = new Promise<void>((resolve) => { this.finished = resolve; });

  constructor(private readonly out: (line: SessionLine) => void, private readonly cfg: AgyConfig, private readonly deps: AgyDeps) {}

  async run(request: ChatRequest): Promise<void> {
    const { history, missed, ...first } = request;
    this.history = history;
    this.missed = missed;
    this.stream = first.stream;
    this.ephemeral = first.ephemeral === true;
    this.pending.push({ ...first, id: first.id ?? '' });
    this.load = this.deps.loader ?? skillLoader(this.cfg.mcpUrl, this.cfg.key);
    try {
      if (this.ephemeral) this.secret = new PrivateHome();
      const folder = chatFolder(this.home, first.chat);
      const [memory] = await Promise.all([(this.deps.memory ?? sessionMemory)(this.cfg), this.open(folder, this.ephemeral ? null : first.resume)]);
      this.rules = rulesText(this.cfg.prompt, memory, this.ephemeral);
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agy: the chat session could not start');
      this.shutdown(clip(`agy could not start this chat: ${errMsg(err)}`, CHAT_ERROR_MAX));
    }
    this.next();
    await this.over;
    await this.secret?.close(this.acp);
  }

  private get home(): string {
    return this.secret?.path ?? this.cfg.home;
  }

  turn(request: TurnRequest): boolean {
    if (this.closed) return false;
    this.pending.push(request);
    this.next();
    return true;
  }

  stop(): void {
    for (const request of this.pending.splice(0)) new AgyReply(request.id, this.out).finish(STOPPED);
    this.halt();
  }

  readonly drop = (id: string): boolean => dropPending(this.pending, id);

  now(id: string): void {
    if (this.pending[0]?.id === id) this.halt();
  }

  private halt(): void {
    const reply = this.asking;
    if (reply === null || reply.stopping) return;
    reply.stopping = true;
    if (reply.sent && this.id !== null) this.acp?.notify('session/cancel', { sessionId: this.id });
  }

  end(): void {
    this.ending = true;
    this.shutdown(ENDED_EARLY);
  }

  private async open(folder: string, resume: string | null): Promise<void> {
    const acp = new Acp(this.deps.start(folder, this.secret), {
      update: (params) => { this.update(params); },
      request: (method, params) => this.request(method, params),
      exited: (code, said) => { this.exited(code, said); },
    });
    this.acp = acp;
    await acp.call('initialize', { protocolVersion: 1, clientCapabilities: CLIENT }, START_MS);
    const servers = [metroServer(this.cfg.mcpUrl, this.cfg.key, this.stream, this.ephemeral)];
    const known = resume === null ? null : agySessionOf(resume);
    const loaded = known !== null && (await this.loaded(acp, known, folder, servers));
    this.id = loaded ? known : await this.made(acp, folder, servers);
    this.fresh = !loaded;
    if (!this.ephemeral) this.out({ t: 'session', id: `${AGY_SESSION}${this.id}` });
  }

  private async loaded(acp: Acp, id: string, cwd: string, mcpServers: McpServer[]): Promise<boolean> {
    try {
      await acp.call('session/load', { sessionId: id, cwd, mcpServers }, START_MS);
      return true;
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agy: the conversation of this chat could not be loaded, so a new one starts with its earlier messages');
      return false;
    }
  }

  private async made(acp: Acp, cwd: string, mcpServers: McpServer[]): Promise<string> {
    const made = await acp.call('session/new', { cwd, mcpServers }, START_MS);
    const id = sessionIdOf(isRecord(made) ? made.sessionId : null);
    if (id === null) throw new Error('agy answered no session id');
    return id;
  }

  private next(): void {
    if (this.asking !== null || this.closed || this.id === null) return;
    const request = this.pending.shift();
    if (request === undefined) {
      this.out({ t: 'idle' });
      return;
    }
    const reply = new AgyReply(request.id, this.out, request.quiet);
    this.asking = reply;
    this.answer(request, reply)
      .catch((err: unknown) => {
        if (!this.closed) log.warn(this.ephemeral ? {} : { err: errMsg(err) }, 'agy: a chat turn failed');
        reply.finish(reply.stopping ? STOPPED : failed(err));
      })
      .finally(() => {
        if (this.asking === reply) this.asking = null;
        this.next();
      });
  }

  private async answer(request: TurnRequest, reply: AgyReply): Promise<void> {
    const acp = this.acp;
    const id = this.id;
    if (acp === null || id === null) throw new Error('agy is not running');
    await this.choose(acp, id, request);
    const prompt = await this.promptOf(request);
    if (reply.stopping || this.closed) {
      reply.finish(STOPPED);
      return;
    }
    reply.sent = true;
    const result = await acp.call('session/prompt', { sessionId: id, prompt });
    this.fresh = false;
    this.history = undefined;
    this.missed = undefined;
    if (!reply.parts.passed || reply.stopping) {
      this.ended(reply, result);
      return;
    }
    this.spent(reply, result);
    log.info('agy: a turn ended without an answer to the person, so the agent is asked once more');
    this.ended(reply, await acp.call('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: NUDGE }] }));
  }

  private async choose(acp: Acp, id: string, request: TurnRequest): Promise<void> {
    const want = this.cfg.pick.model;
    if (want !== this.model) {
      await acp.call('session/set_model', { sessionId: id, modelId: want }, SET_MS);
      this.model = want;
      this.level = null;
    }
    const level = levelOf(request.effort ?? this.cfg.effort);
    if (level === null || level === this.level) return;
    try {
      await acp.call('session/set_config_option', { sessionId: id, configId: 'thought_level', value: level }, SET_MS);
      this.level = level;
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agy: the effort picked for this message could not be applied, so the model keeps its own');
    }
  }

  private async promptOf(request: TurnRequest): Promise<AcpBlock[]> {
    const content = acpBlocks(await turnContent(request, personLoader(this.load, request.id, this.out), this.images()));
    const earlier = this.fresh ? historyText(this.history) : missedText(this.missed);
    const before = earlier === null ? [] : [{ type: 'text' as const, text: earlier }];
    return this.fresh ? [{ type: 'text', text: this.rules }, ...before, ...content] : [...before, ...content];
  }

  private spent(reply: AgyReply, result: unknown): number {
    const usage = usageOf(result);
    if (usage !== null) this.out({ t: 'usage', r: reply.id, model: this.model, ...usage });
    return usage?.total ?? 0;
  }

  private ended(reply: AgyReply, result: unknown): void {
    const reason = isRecord(result) ? result.stopReason : undefined;
    const tokens = this.spent(reply, result);
    if (reply.stopping || reason === 'cancelled') reply.finish(STOPPED, tokens);
    else if (reason === 'refusal') reply.finish({ state: 'error', error: REFUSED }, tokens);
    else reply.finish(reply.settled ? DONE : { state: 'error', error: NO_ANSWER }, tokens);
  }

  private images(): ImageReader | null {
    return this.cfg.computer === null ? null : computerImages((name, args) => this.metroCall(name, args));
  }

  private metroCall(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    this.metro ??= (this.deps.openMetro ?? chatMetro)(this.cfg, this.stream, undefined, this.ephemeral);
    return this.metro.then((metro) => metro.call(name, args));
  }

  private listening(params: Params): AgyReply | null {
    const reply = this.asking;
    return reply?.sent === true && !reply.done && params.sessionId === this.id ? reply : null;
  }

  private update(params: Params): void {
    const reply = this.listening(params);
    const update = isRecord(params.update) ? params.update : null;
    if (reply === null || update === null) return;
    const kind = update.sessionUpdate;
    if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') reply.parts.text(chunkText(update.content), kind === 'agent_thought_chunk');
    else if (kind === 'tool_call' || kind === 'tool_call_update') this.tool(reply, update);
  }

  private tool(reply: AgyReply, update: Params): void {
    const known = this.calls.get(typeof update.toolCallId === 'string' ? update.toolCallId : '');
    const call = agyToolOf(update, known?.call);
    if (call === null) return;
    const at = known?.at ?? Date.now();
    this.calls.set(call.id, { call, at });
    reply.parts.tool(call);
    this.shareFrom(reply, call, known?.call, at);
  }

  private shareFrom(reply: AgyReply, call: AgyTool, before: AgyTool | undefined, at: number): void {
    const file = sharedByCall(call, before);
    if (file !== null) shareIn(reply, file, this.out);
    if (call.ended && call.ok && call.own === IMAGE_TOOL) this.shareImage(reply, call, at);
  }

  private shareImage(reply: AgyReply, call: AgyTool, since: number): void {
    if (this.id === null) return;
    const image = generatedImage(brainFolder(this.home, this.id), call.args.ImageName, since, this.shared);
    if (image === null) {
      log.warn({}, 'agy: generate_image ended but Metro found no new image to show in the chat');
      return;
    }
    this.shared.add(basename(image.path));
    const n = reply.parts.reserve();
    if (n !== null && sendImage(image, reply.id, n, this.out)) log.info({ bytes: image.size }, 'agy: a generated image went to the chat');
  }

  private request(method: string, params: Params): Params | null {
    if (method !== 'session/request_permission') return null;
    if (!allowedCall(params.toolCall)) log.warn({ tool: calledTool(params.toolCall) }, 'agy: Metro refused a tool, since only its own tools, search_web and generate_image run in a chat');
    return permissionAnswer(params);
  }

  private exited(code: number | null, said: string): void {
    if (this.closed) return;
    log.warn(this.ephemeral ? { code } : { code, said }, 'agy: it stopped while its chat was open');
    this.shutdown(said === '' ? ENDED_EARLY : clip(`${ENDED_EARLY} agy said: ${said}`, CHAT_ERROR_MAX));
  }

  private shutdown(failure: string): void {
    if (this.closed) return;
    this.closed = true;
    const outcome: Outcome = this.ending ? STOPPED : { state: 'error', error: failure };
    const asking = this.asking;
    this.asking = null;
    asking?.finish(asking.stopping ? STOPPED : outcome);
    for (const request of this.pending.splice(0)) new AgyReply(request.id, this.out).finish(outcome);
    this.acp?.stop();
    this.metro?.then((metro) => { metro.close(); }).catch((err: unknown) => { log.debug({ err: errMsg(err) }, 'agy: the metro link was not open'); });
    this.finished();
  }
}

function chunkText(content: unknown): string {
  return isRecord(content) && content.type === 'text' && typeof content.text === 'string' ? content.text : '';
}
