import { randomUUID } from 'node:crypto';
import { imagesIn, type ImageReader } from './chat-files.js';
import { query, type CanUseTool, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_ERROR_MAX, clip } from '@metro-labs/core/chat';
import { approvalId, newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import type { ChatAnswers } from '@metro-labs/core/chat-question';
import type { JobEnd } from '@metro-labs/core/chat-job';
import { JobNotices } from './chat-jobs.js';
import { ChatAskers } from './chat-askers.js';
import { askResult, ChatAsks, DENIED, questionRefusal, type Answered } from './chat-asks.js';
import { TagAsks } from './chat-tags-tool.js';
import { TurnInput } from './chat-input.js';
import { ChatHeaders, type ChatChoice } from './chat-headers.js';
import type { SessionLine } from './chat-lines.js';
import { CallMeter, covers, NO_ANSWER, outcomeOf, Reply, writtenIn, type Outcome } from './chat-reply.js';
import { settled, turnContent, type ChatRequest, type TurnRequest } from './chat-request.js';
import { personLoader, skillLoader, type SkillLoader } from './chat-skill-load.js';
import { chatMetro, type ChatMetro, type OpenMetro } from './chat-metro.js';
import { chatOptions, resolvedResume } from './chat-turn.js';
import { SessionTimers, type SessionTiming } from './chat-timers.js';
import { WorkBook, type WorkerEnd } from './chat-work.js';
import type { RunnerConfig } from './config.js';
import { stageFor } from './stage-file.js';
import { sessionMemory } from './memory.js';
import { openClaude } from './private-home.js';
import type { OpenSession } from './runner.js';
import { chatWorkers, WorkerModels } from './worker-models.js';
import { startedCommand } from './session-watch.js';
import { chatServer, type SharedFile } from './share-file.js';

const NUDGE = "Metro: your last turn ended without an answer to the person's chat message above. Answer them now, here.";
const ENDED_EARLY = 'The agent stopped before it finished this reply.';
const NO_SESSION = "Metro could not give back this chat's earlier messages right now, so this message was not answered. Send it again in a moment.";

const unanswered = (tool: string): string => `Metro denied ${tool} for a worker of this chat: nobody answered in 30 minutes.`;

const DONE: Outcome = { state: 'done', error: null };
const STOPPED: Outcome = { state: 'stopped', error: null };

type Content = SDKUserMessage['message']['content'];

const OUTPUT: ReadonlySet<string> = new Set(['assistant', 'stream_event', 'user']);

const ownOutput = (message: SDKMessage): boolean => OUTPUT.has(message.type) && 'parent_tool_use_id' in message && message.parent_tool_use_id === null;

export class ChatSession {
  private readonly book: WorkBook;
  private readonly askers: ChatAskers;
  readonly tags: TagAsks;
  private readonly timers: SessionTimers;
  private readonly calls = new CallMeter();
  private readonly asks = new ChatAsks();
  private readonly pending: TurnRequest[] = [];
  private readonly notices = new JobNotices();
  private session: Query | null = null;
  private input: TurnInput | null = null;
  private asking: Reply | null = null;
  private claimed: Reply | null = null;
  private post: Reply | null = null;
  private turning = false;
  private sessionId: string | null = null;
  private ephemeral = false;
  private closed = false;
  private ending = false;
  private shownWorkers = '[]';
  private headers: ChatHeaders | null = null;
  private metro: ChatMetro | null = null;
  private load: SkillLoader = () => Promise.resolve(null);
  private images: ImageReader | null = null;

  constructor(private readonly out: (line: SessionLine) => void, private readonly open: OpenSession = query, timing?: Partial<SessionTiming>, private readonly loader?: SkillLoader, private readonly memory: (cfg: RunnerConfig) => Promise<string> = sessionMemory, private readonly stage: typeof stageFor = stageFor, private readonly openMetro: OpenMetro = chatMetro) {
    this.book = new WorkBook(() => { this.workersChanged(); });
    this.askers = new ChatAskers(() => (this.claimed ?? this.asking)?.owners ?? [], (line) => { this.out(line); });
    this.tags = new TagAsks((line) => { this.out(line); });
    this.timers = new SessionTimers(timing, { quiet: () => { this.quietCheck(); }, overtime: (task, note) => { this.overtime(task, note); }, shells: (count) => { this.out({ t: 'shells', count }); } });
  }

  async run(cfg: RunnerConfig, request: ChatRequest, live = true): Promise<void> {
    this.ephemeral = request.ephemeral === true;
    const first = this.turnReply(request.id ?? '');
    this.input = new TurnInput();
    this.asking = first;
    this.headers = new ChatHeaders(process.env.ANTHROPIC_CUSTOM_HEADERS, request);
    this.load = this.loader ?? skillLoader(cfg.mcpUrl, cfg.key);
    const { search, choices } = chatWorkers(cfg, request.chat);
    const [memory, staged, metro, models] = await Promise.all([this.memory(cfg), this.stage(cfg, request.resume), this.openMetro(cfg, request.stream, search, this.ephemeral), choices]);
    this.metro = metro;
    this.images = imagesIn(cfg.computer, (name, args) => metro.call(name, args));
    if (this.closed || first.stopping) { this.shutdown(ENDED_EARLY); return; }
    const res = resolvedResume(cfg, request.resume, staged, this.ephemeral);
    if (!res.ok) {
      log.warn({}, "chat: Metro could not give back the chat's session, so the message was refused rather than answered in a fresh session");
      this.shutdown(NO_SESSION);
      return;
    }
    const options = chatOptions(cfg, metro.tools.config, res.resume, this.canUseTool, this.headers.env(process.env), chatServer(this.share, cfg.agentHome, (title) => { this.out({ t: 'title', title }); }, undefined, this.ephemeral ? null : this.tags.when(live), cfg.computer === null, this.ephemeral), live, live ? this.askers : null, memory, this.ephemeral);
    const workers = new WorkerModels();
    const { session, clean } = openClaude(this.open, this.input, workers.register(options, models, search), this.ephemeral ? cfg.claudeDir : null);
    this.session = session;
    workers.apply(session, cfg.model, cfg.routeModels).catch((err: unknown) => { log.warn({ err: errMsg(err) }, 'chat: the session could not be held to the Gateway page model'); });
    this.sendFirst(settled(request, res.resume !== null), first);
    await this.consume(session);
    await clean();
  }

  private async consume(session: Query): Promise<void> {
    let failure = ENDED_EARLY;
    try {
      for await (const message of session) {
        this.take(message);
        if (this.closed) break;
      }
    } catch (err) {
      if (!this.closed) log.warn({ err: errMsg(err) }, 'chat: the session failed');
      failure = clip(errMsg(err), CHAT_ERROR_MAX);
    } finally {
      this.shutdown(failure);
    }
  }

  turn(request: TurnRequest): boolean {
    if (this.closed) return false;
    this.pending.push(request);
    this.next();
    this.timers.settle();
    return true;
  }

  job(end: JobEnd): void {
    if (this.closed) return;
    this.notices.add(end);
    this.next();
  }

  answer(id: string, allow: boolean, answers: ChatAnswers | null = null): void {
    this.asks.answer(id, allow, answers);
  }

  stop(): void {
    for (const request of this.pending.splice(0)) this.turnReply(request.id).finish(STOPPED);
    const reply = this.asking;
    if (reply === null || reply.stopping) return;
    reply.stopping = true;
    this.asks.deny(reply);
    if (this.claimed === reply || this.claimed === null) this.interrupt();
  }

  stopWorkers(): void {
    for (const task of this.book.running) this.stopTask(task);
  }

  stopWorker(tool: string): void {
    const task = this.book.taskOf(tool);
    if (task !== null) this.stopTask(task);
  }

  private stopTask(task: string): void {
    this.session?.stopTask(task).catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'chat: a worker could not be stopped');
    });
  }

  end(note: string | null = null): void {
    if (this.closed) return;
    if (note !== null && this.book.running.length > 0) this.openPost().parts.note(note);
    this.ending = true;
    this.shutdown(ENDED_EARLY);
  }

  private sendFirst(request: ChatRequest, reply: Reply): void {
    turnContent(request, personLoader(this.load, request.id, this.out), this.images)
      .then((content) => {
        if (!this.closed) this.input?.push(this.message(content, reply));
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'chat: the first message could not be handed to the session');
        this.shutdown(clip(errMsg(err), CHAT_ERROR_MAX));
      });
  }

  readonly share = (file: SharedFile): boolean => {
    const reply = this.claimed ?? this.asking;
    const n = reply?.parts.reserve() ?? null;
    if (reply === null || n === null) return false;
    reply.touch();
    this.out({ t: 'share', r: reply.id, n, ...file });
    return true;
  };

  private askedIn(agent: string | undefined): Reply {
    return agent === undefined ? (this.claimed ?? this.asking ?? this.openPost()) : this.openPost();
  }

  private readonly canUseTool: CanUseTool = async (tool, input, options) => {
    const refusal = questionRefusal(tool, input, options.agentID);
    if (refusal !== null) return { behavior: 'deny', message: refusal };
    const owners = options.agentID === undefined ? null : await this.askers.ownersOfAgent(options.agentID);
    const reply = this.askedIn(options.agentID);
    const id = approvalId();
    this.out({ t: 'ask', id, of: owners ?? [...reply.owners] });
    const n = reply.parts.ask(id, tool, input);
    if (n === null || this.closed || reply.stopping) return { behavior: 'deny', message: DENIED };
    reply.asks += 1;
    const answered = await this.asks.wait(id, tool, input, reply, options.signal);
    reply.asks -= 1;
    this.settleAsk(reply, n, answered, tool);
    return askResult(tool, input, answered, options.signal.aborted);
  };

  private settleAsk(reply: Reply, n: number, answered: Answered, tool: string): void {
    reply.parts.answered(n, answered.decision === 'allow' ? 'allowed' : 'denied', answered.answers);
    if (answered.decision === 'timeout' && reply.kind === 'post') reply.parts.note(unanswered(tool));
    this.timers.settle();
  }

  private take(message: SDKMessage): void {
    this.noteSession(message);
    this.timers.active();
    const end = this.book.observe(message);
    if (end !== null) this.workerEnded(end);
    this.reported(this.askers.observe(message));
    const started = startedCommand({ ...message });
    if (started !== null) this.commandStarted(started);
    else if (message.type === 'system') this.system(message);
    else if (message.type === 'result') this.turnEnded(message);
    else if (ownOutput(message)) this.frame(message);
    this.timers.settle();
  }

  private system(message: Extract<SDKMessage, { type: 'system' }>): void {
    if (message.subtype === 'init') this.turnStarted();
    else if (message.subtype === 'task_notification' && message.skip_transcript !== true && message.ambient !== true) this.timers.notice();
    else if (message.subtype === 'session_state_changed' && message.state === 'idle') this.turning = false;
  }

  private turnStarted(): void {
    this.turning = true;
    this.timers.started();
  }

  private commandStarted(uuid: string): void {
    if (this.asking !== null && this.asking.uuid === uuid) this.claim(this.asking);
  }

  private frame(message: SDKMessage): void {
    this.turnStarted();
    this.calls.observe(message);
    const asking = this.asking;
    if (asking !== null && this.claimed !== asking && covers(message, asking.uuid)) this.claim(asking);
    if (this.claimed === null) this.claim(this.openPost());
    this.claimed?.parts.take(message);
  }

  private claim(reply: Reply): void {
    if (this.claimed === reply) return;
    if (this.claimed !== null && this.claimed === this.post) this.closePost(DONE);
    this.claimed = reply;
    if (reply.stopping) this.interrupt();
  }

  private turnEnded(result: Extract<SDKMessage, { type: 'result' }>): void {
    this.turning = false;
    const asking = this.asking;
    const claimed = this.claimed;
    this.claimed = null;
    const ours = asking !== null && (claimed === asking || covers(result, asking.uuid));
    const spender = ours ? asking : claimed;
    const lastCall = this.calls.take();
    if (spender !== null) spender.spend(lastCall, writtenIn(result));
    if (claimed !== null && claimed !== asking && claimed === this.post) this.closePost(outcomeOf(result));
    if (ours) this.answered(asking, outcomeOf(result));
    this.next();
  }

  private answered(reply: Reply, outcome: Outcome): void {
    if (reply.stopping) this.endTurn(reply, STOPPED);
    else if (outcome.state === 'error' || reply.spoke) this.endTurn(reply, outcome);
    else if (reply.nudged) this.endTurn(reply, { state: 'error', error: NO_ANSWER });
    else {
      reply.nudged = true;
      log.info('chat: a turn ended without an answer to the person, so the agent is asked once more');
      this.input?.push(this.message(NUDGE, reply));
    }
  }

  private endTurn(reply: Reply, outcome: Outcome): void {
    reply.finish(outcome);
    if (this.asking === reply) this.asking = null;
  }

  private next(): void {
    if (this.asking !== null || this.turning || this.closed || this.input === null) return;
    const request = this.pending.shift();
    if (request === undefined) {
      this.turning = this.notices.pushNext(this.input);
      return;
    }
    const reply = this.turnReply(request.id);
    this.asking = reply;
    const switched = this.switched(request).catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'chat: the model or effort picked for this message could not be applied, so the last one stays');
    });
    Promise.all([turnContent(request, personLoader(this.load, request.id, this.out), this.images), switched])
      .then(([content]) => { this.input?.push(this.message(content, reply)); })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'chat: a message could not be handed to the session');
        this.shutdown(clip(errMsg(err), CHAT_ERROR_MAX));
      });
  }

  private switched(choice: ChatChoice): Promise<void> {
    const session = this.session;
    return session === null || this.headers === null ? Promise.resolve() : this.headers.follow(session, choice);
  }

  private turnReply(id: string): Reply {
    return new Reply(id, 'turn', this.out, this.book);
  }

  private message(content: Content, reply: Reply): SDKUserMessage {
    const uuid = randomUUID();
    reply.uuid = uuid;
    return { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid };
  }

  private openPost(): Reply {
    if (this.post === null || this.post.ended) this.post = new Reply(newId(), 'post', this.out, this.book, this.askers.takeReported());
    return this.post;
  }

  private closePost(outcome: Outcome): void {
    const post = this.post;
    if (post === null || post.asks > 0) return;
    this.post = null;
    if (this.claimed === post) this.claimed = null;
    post.finish(outcome.state === 'error' && !post.shown ? DONE : outcome);
  }

  private reported(owners: readonly string[]): void {
    if (owners.length > 0 && this.post !== null && !this.post.ended) this.post.addOwners(owners);
  }

  private workerEnded(end: WorkerEnd): void {
    this.timers.ended(end.task);
    if (end.revised !== null) this.out({ t: 'revise', r: end.revised.owner, n: end.revised.n, part: end.revised.part });
  }

  private workersChanged(): void {
    this.timers.hold(this.book.shells);
    this.timers.track(this.book.running, (task) => this.book.descriptionOf(task));
    const workers = this.book.workers();
    const shown = JSON.stringify(workers);
    if (shown === this.shownWorkers) return;
    this.shownWorkers = shown;
    this.out({ t: 'workers', workers });
  }

  private overtime(task: string, note: string): void {
    if (this.session === null || !this.book.running.includes(task)) return;
    this.openPost().parts.note(note);
    this.stopTask(task);
  }

  private quietCheck(): void {
    if (this.timers.hold(this.book.shells) || this.closed || this.asking !== null || this.turning || this.pending.length > 0 || this.book.running.length > 0 || this.asks.size > 0) return;
    this.closePost(DONE);
    if (this.post === null) this.out({ t: 'idle' });
  }

  private interrupt(): void {
    this.session?.interrupt().then(
      () => undefined,
      (err: unknown) => { log.warn({ err: errMsg(err) }, 'chat: the turn could not be interrupted'); },
    );
  }

  private noteSession(message: SDKMessage): void {
    if (this.ephemeral || this.sessionId !== null || !('session_id' in message) || typeof message.session_id !== 'string' || message.session_id === '') return;
    this.sessionId = message.session_id;
    this.out({ t: 'session', id: message.session_id });
  }

  private shutdown(failure: string): void {
    this.metro?.close();
    if (this.closed) return;
    this.closed = true;
    this.timers.clear();
    this.asks.deny();
    const asking = this.asking;
    this.asking = null;
    asking?.finish(asking.stopping || this.ending ? STOPPED : { state: 'error', error: failure });
    const post = this.post;
    this.post = null;
    post?.finish(DONE);
    this.input?.close();
    this.session?.close();
  }
}
