import { CHAT_ERROR_MAX, clip } from '@metro-labs/core/chat';
import type { JobEnd } from '@metro-labs/core/chat-job';
import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { CODEX_SESSION } from '@metro-labs/core/session-paths';
import { computerImages, type ImageReader } from './chat-files.js';
import type { ChatChoice } from './chat-headers.js';
import { jobNotice } from './chat-jobs.js';
import { shareIn, type SessionLine } from './chat-lines.js';
import { NO_ANSWER, Reply, type Outcome } from './chat-reply.js';
import { settled, turnContent, type ChatRequest, type TurnRequest } from './chat-request.js';
import { CODEX_CHAT_RULES, EPHEMERAL_CHAT_RULE } from './chat-rules.js';
import { personLoader, skillLoader, type SkillLoader } from './chat-skill-load.js';
import { codexConfig, codexEnv, codexPlaces, writeCodexHome, type CodexPlaces, type CodexSettings } from './codex-config.js';
import { choiceParams, openThread, startCodex } from './codex-start.js';
import { codexInput, type CodexInput } from './codex-input.js';
import { CodexItems } from './codex-items.js';
import { metroOnce } from './codex-metro.js';
import { CodexRpc, type CodexChild } from './codex-rpc.js';
import { CodexTurn, DONE, errorText, idOf, lastUsage, readableError, sameChoice, STOPPED, turnOutcome, type Entry } from './codex-turn.js';
import { appended, sessionMemory } from './memory.js';
import type { RunnerConfig } from './config.js';
import { PrivateHome } from './private-home.js';

const NUDGE = "Metro: your last turn ended without an answer to the person's chat message above. Answer them now, here.";
const STEERED = 'Metro: the agent answers this message together with the next one, below.';
const NO_HOOKS = { placed: (): undefined => undefined, result: (): null => null, held: (): boolean => false };

export interface CodexChatDeps {
  start: (bin: string, places: CodexPlaces, env: NodeJS.ProcessEnv) => CodexChild;
  memory: (cfg: RunnerConfig) => Promise<string>;
  loader?: SkillLoader;
  images?: ImageReader | null;
}

const DEFAULTS: CodexChatDeps = { start: startCodex, memory: sessionMemory };

type Params = Record<string, unknown>;

export class CodexChat {
  private rpc: CodexRpc | null = null;
  private thread: string | null = null;
  private active: CodexTurn | null = null;
  private readonly early: { method: string; params: Params }[] = [];
  private requireConfirmedStart = false;
  private starting: Entry | null = null;
  private readonly queue: Entry[] = [];
  private readonly subs = new Set<string>();
  private readonly items: CodexItems;
  private post: Reply | null = null;
  private settings: CodexSettings | null = null;
  private load: SkillLoader = () => Promise.resolve(null);
  private images: ImageReader | null = null;
  private lastOwners: string[] = [];
  private lastChoice: ChatChoice = { effort: null, model: null };
  private lastError: string | null = null;
  private secret: PrivateHome | null = null;
  private feeding = false;
  private quiet = false;
  private closed = false;
  private ending = false;
  private finish: () => void = () => undefined;
  private readonly finished = new Promise<void>((resolve) => { this.finish = resolve; });

  constructor(private readonly out: (line: SessionLine) => void, private readonly deps: CodexChatDeps = DEFAULTS) {
    this.items = new CodexItems({
      replyFor: () => this.active?.reply ?? this.openPost(),
      called: (id) => { this.out({ t: 'call', id, of: [...(this.active?.owners ?? this.lastOwners)] }); },
      share: (reply, file) => { shareIn(reply, file, this.out); },
    });
  }

  async run(settings: CodexSettings, request: ChatRequest): Promise<void> {
    this.settings = settings;
    const reply = this.turnReply(request.id ?? '');
    this.queue.push(this.personEntry(request, reply));
    this.load = this.deps.loader ?? skillLoader(settings.cfg.mcpUrl, settings.cfg.key);
    this.images = this.deps.images === undefined ? computerImages(metroOnce(settings.cfg.mcpUrl, settings.cfg.key, request.stream ?? null, undefined, request.ephemeral === true)) : this.deps.images;
    await this.open(settings, request);
    this.pump();
    await this.finished.then(() => this.secret?.close(this.rpc));
  }

  turn(request: TurnRequest): boolean {
    if (this.closed) return false;
    this.queue.push(this.personEntry(request, this.turnReply(request.id)));
    this.pump();
    return true;
  }

  job(end: JobEnd): void {
    if (this.closed) return;
    this.queue.push({ reply: null, request: null, text: jobNotice(end), choice: this.lastChoice, steerable: false });
    this.pump();
  }

  stop(): void {
    for (const entry of this.queue.splice(0)) {
      if (entry.reply?.kind === 'turn') entry.reply.finish(STOPPED);
      else this.queue.push(entry);
    }
    const starting = this.starting?.reply ?? null;
    if (starting !== null) starting.stopping = true;
    const turn = this.active;
    if (turn === null || turn.reply.stopping) return;
    turn.reply.stopping = true;
    this.interrupt(turn);
  }

  end(note: string | null = null): void {
    if (this.closed) return;
    if (note !== null && this.subs.size > 0) this.openPost().parts.note(note);
    this.ending = true;
    this.shutdown('The agent stopped before it finished this reply.');
  }

  private async open(settings: CodexSettings, request: ChatRequest): Promise<void> {
    const { cfg } = settings;
    const ephemeral = request.ephemeral === true;
    this.secret = ephemeral ? new PrivateHome() : null;
    const places = codexPlaces(settings.home, request.chat, this.secret);
    try {
      writeCodexHome(places, codexConfig({ gateway: settings.gateway, mcp: cfg.mcpUrl, chat: request.chat, stream: request.stream ?? null, pick: settings.pick, ephemeral }));
      const memory = await this.deps.memory(cfg);
      if (this.closed) return;
      const rpc = new CodexRpc(this.deps.start(settings.bin, places, codexEnv(process.env, places, cfg.key)), { notify: (method, params) => { this.notified(method, params); }, gone: (reason) => { this.shutdown(clip(`Codex stopped before it finished this reply: ${reason}`, CHAT_ERROR_MAX)); } });
      this.rpc = rpc;
      const opened = await openThread(rpc, places, ephemeral ? null : request.resume, appended([cfg.prompt, memory, CODEX_CHAT_RULES, ephemeral ? EPHEMERAL_CHAT_RULE : null]));
      this.thread = opened.thread;
      const first = this.queue[0];
      if (first !== undefined && first.request !== null) first.request = settled(first.request, opened.resumed);
      if (!ephemeral) this.out({ t: 'session', id: `${CODEX_SESSION}${opened.thread}` });
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'codex: the chat could not start');
      this.shutdown(clip(`The agent could not start this reply: ${errMsg(err)}`, CHAT_ERROR_MAX));
    }
  }

  private personEntry(request: ChatRequest, reply: Reply): Entry {
    return { reply, request, text: '', choice: { effort: request.effort, model: request.model }, steerable: true };
  }

  private turnReply(id: string): Reply {
    return new Reply(id, 'turn', this.out, NO_HOOKS);
  }

  private openPost(): Reply {
    if (this.post === null || this.post.ended) this.post = new Reply(newId(), 'post', this.out, NO_HOOKS, this.lastOwners);
    return this.post;
  }

  private closePost(outcome: Outcome): void {
    const post = this.post;
    this.post = null;
    post?.finish(outcome.state === 'error' && !post.shown ? DONE : outcome);
  }

  private pump(): void {
    if (this.feeding || this.closed || this.thread === null) return;
    const entry = this.queue[0];
    if (entry === undefined) {
      this.idleCheck();
      return;
    }
    if (this.active === null) this.feed(entry, () => this.begin(entry));
    else if (this.canSteer(entry, this.active)) this.feed(entry, () => this.steer(entry));
  }

  private feed(entry: Entry, step: () => Promise<void>): void {
    this.queue.shift();
    this.feeding = true;
    this.quiet = false;
    step()
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'codex: a message could not be handed to Codex');
        entry.reply?.finish({ state: 'error', error: clip(errMsg(err), CHAT_ERROR_MAX) });
      })
      .finally(() => {
        this.feeding = false;
        this.pump();
      })
      .catch((err: unknown) => { log.warn({ err: errMsg(err) }, 'codex: the next message could not be taken'); });
  }

  private canSteer(entry: Entry, turn: CodexTurn): boolean {
    return entry.steerable && entry.request !== null && turn.id !== null && turn.person && !turn.reply.stopping && sameChoice(entry.choice, turn.choice);
  }

  private async inputOf(entry: Entry): Promise<CodexInput[]> {
    if (entry.input !== undefined) return entry.input;
    const content = entry.request === null ? entry.text : await turnContent(entry.request, personLoader(this.load, entry.request.id, this.out), this.images);
    entry.input = codexInput(content);
    return entry.input;
  }

  private async begin(entry: Entry): Promise<void> {
    this.starting = entry;
    try {
      const input = await this.inputOf(entry);
      if (this.closed) return;
      if (this.active !== null) {
        this.queue.unshift(entry);
        return;
      }
      if (entry.reply?.stopping === true) {
        entry.reply.finish(STOPPED);
        return;
      }
      await this.started(entry, input);
    } finally {
      this.starting = null;
    }
  }

  private async started(entry: Entry, input: CodexInput[]): Promise<void> {
    const reply = entry.reply ?? this.openPost();
    const owners = entry.reply === null ? [...this.lastOwners] : [...reply.owners];
    const turn = new CodexTurn(reply, owners, entry.choice);
    this.active = turn;
    this.lastError = null;
    if (entry.request !== null) {
      this.lastOwners = owners;
      this.lastChoice = entry.choice;
    }
    try {
      const result = await this.rpcOf().request('turn/start', { threadId: this.thread, input, ...choiceParams(entry.choice, this.settingsOf()) });
      if (this.active !== turn) return;
      turn.id = idOf(result.turn);
      if (turn.id === null) throw new Error('Codex returned no turn ID');
    } catch (err) {
      this.startFailed(turn, err);
      return;
    }
    if (reply.stopping) this.interrupt(turn);
    for (const { method, params } of this.early.splice(0)) {
      if (this.active === turn) this.mainEvent(method, params);
    }
  }

  private startFailed(turn: CodexTurn, err: unknown): void {
    if (this.active !== turn) return;
    this.active = null;
    this.early.length = 0;
    this.requireConfirmedStart = true;
    log.warn({ err: errMsg(err) }, 'codex: the turn start was not confirmed');
    const error = clip(`Metro could not confirm that Codex started this reply: ${readableError(errMsg(err))}`, CHAT_ERROR_MAX);
    turn.reply.finish(turn.reply.stopping ? STOPPED : { state: 'error', error });
  }

  private async steer(entry: Entry): Promise<void> {
    const input = await this.inputOf(entry);
    const turn = this.active;
    if (this.closed) return;
    if (turn === null || turn.id === null) {
      this.queue.unshift(entry);
      return;
    }
    try {
      await this.rpcOf().request('turn/steer', { threadId: this.thread, input, expectedTurnId: turn.id }, () => { this.steered(turn, entry); });
    } catch (err) {
      log.info({ err: errMsg(err) }, 'codex: a message could not join the running turn, so it starts the next one');
      this.queue.unshift({ ...entry, steerable: false });
    }
  }

  private steered(turn: CodexTurn, entry: Entry): void {
    const reply = entry.reply ?? this.turnReply('');
    if (this.active !== turn) {
      reply.finish(DONE);
      return;
    }
    const old = turn.reply;
    if (!old.spoke) old.parts.note(STEERED);
    old.finish(DONE);
    turn.reply = reply;
    turn.owners.push(...reply.owners);
    this.lastOwners = [...turn.owners];
  }

  private interrupt(turn: CodexTurn): void {
    if (turn.id === null || this.rpc === null) return;
    this.rpc.request('turn/interrupt', { threadId: this.thread, turnId: turn.id }).catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'codex: the turn could not be interrupted');
    });
  }

  private settingsOf(): CodexSettings {
    if (this.settings === null) throw new Error('Codex has no settings');
    return this.settings;
  }

  private rpcOf(): CodexRpc {
    if (this.rpc === null) throw new Error('Codex is not running');
    return this.rpc;
  }

  private readonly main: Record<string, (params: Params) => void> = {
    'turn/completed': (params) => { this.completed(params); },
    'item/started': (params) => { this.items.started(params); },
    'item/completed': (params) => { this.items.completed(params, true); },
    'item/agentMessage/delta': (params) => { this.items.delta(params); },
    'thread/tokenUsage/updated': (params) => { this.spent(params); },
    error: (params) => { this.failed(params); },
  };

  private readonly sub: Record<string, (params: Params, thread: string) => void> = {
    'turn/started': (_params, thread) => {
      this.subs.add(thread);
      this.quiet = false;
    },
    'turn/completed': (_params, thread) => { this.subEnded(thread); },
    'item/started': (params) => { this.items.started(params); },
    'item/completed': (params) => { this.items.completed(params, false); },
  };

  private notified(method: string, params: Params): void {
    if (this.closed) return;
    const thread = typeof params.threadId === 'string' ? params.threadId : this.thread;
    if (thread !== null && thread !== this.thread) this.sub[method]?.(params, thread);
    else if (method === 'turn/started') this.mainStarted(params);
    else this.mainEvent(method, params);
  }

  private mainEvent(method: string, params: Params): void {
    const turn = this.active;
    const handle = this.main[method];
    if (turn === null || handle === undefined) return;
    if (turn.id === null) this.early.push({ method, params });
    else if ((params.turnId ?? idOf(params.turn)) === turn.id) handle(params);
  }

  private mainStarted(params: Params): void {
    const id = idOf(params.turn);
    if (this.active !== null || this.requireConfirmedStart || id === null) return;
    this.active = new CodexTurn(this.openPost(), [...this.lastOwners], this.lastChoice);
    this.active.id = id;
    this.quiet = false;
  }

  private completed(params: Params): void {
    const turn = this.active;
    const info = isRecord(params.turn) ? params.turn : {};
    if (turn === null) return;
    this.active = null;
    const outcome = turnOutcome(info, turn.reply.stopping, this.lastError);
    if (turn.person) this.answered(turn, outcome);
    else if (turn.reply === this.post) this.closePost(outcome);
    else turn.reply.finish(outcome);
    this.pump();
  }

  private answered(turn: CodexTurn, outcome: Outcome): void {
    const { reply } = turn;
    if (outcome.state !== 'done' || reply.spoke) reply.finish(outcome);
    else if (reply.nudged) reply.finish({ state: 'error', error: NO_ANSWER });
    else {
      reply.nudged = true;
      log.info('codex: a turn ended without an answer to the person, so the agent is asked once more');
      this.queue.unshift({ reply, request: null, text: NUDGE, choice: turn.choice, steerable: false });
    }
  }

  private spent(params: Params): void {
    const usage = lastUsage(params);
    this.active?.reply.spend(usage.input, usage.output);
  }

  private failed(params: Params): void {
    if (params.willRetry === true) return;
    const said = errorText(params.error);
    if (said !== null) this.lastError = readableError(said);
  }

  private subEnded(thread: string): void {
    this.subs.delete(thread);
    if (this.active === null) this.pump();
  }

  private idleCheck(): void {
    if (this.active !== null || this.starting !== null || this.subs.size > 0 || this.quiet || this.closed) return;
    this.closePost(DONE);
    this.quiet = true;
    this.out({ t: 'idle' });
  }

  private shutdown(failure: string): void {
    if (this.closed) return;
    this.closed = true;
    const outcome = (reply: Reply): Outcome => (reply.stopping || this.ending ? STOPPED : { state: 'error', error: failure });
    const turn = this.active;
    this.active = null;
    const open = [...(turn === null || turn.reply === this.post ? [] : [turn.reply]), this.starting?.reply ?? null, ...this.queue.splice(0).map((entry) => entry.reply)];
    for (const reply of open) reply?.finish(outcome(reply));
    this.post?.finish(DONE);
    this.post = null;
    this.rpc?.close();
    this.finish();
  }
}
