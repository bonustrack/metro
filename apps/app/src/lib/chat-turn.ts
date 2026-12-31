import { startedPart } from '@metro-labs/core/chat-workers';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { applyTurnEvent, type ChatPart, type ReplyState } from '@metro-labs/core/chat';
import { ForbiddenError, NotFoundError } from '@metro-labs/client/api/client';
import type { Delivery, StreamHandlers, TurnChoice, TurnView } from '@metro-labs/client/api/chat-turns';
import { refreshChat, refreshChats, sendChatMessage } from './chat-queries.js';
import { busyChat, choiceIn, Handing, handingOf, inOrder, TURN_API, type HandOptions, type TurnApi } from './chat-handover.js';
import { bounded, pause, streamed } from './chat-live.js';
import { heldAs, takeGoOns, takeSend } from './chat-sends.js';
import { refuseWatch, WATCH_API } from './chat-watch.js';
import { uploadsRunning } from './chat-uploads.js';
import { logError } from './log.js';
import { queryError } from './queries.js';

export type { TurnApi } from './chat-handover.js';

type LivePhase = 'idle' | 'uploading' | 'starting' | 'waiting' | 'live' | 'done' | 'missing' | 'failed';

export type TryAgain = 'send' | 'watch';

export interface LiveTurn {
  phase: LivePhase;
  parts: ChatPart[];
  state: ReplyState | null;
  error: string | null;
  delivery: Delivery;
  again: TryAgain;
  answers: string[];
}

const IDLE_TURN: LiveTurn = { phase: 'idle', parts: [], state: null, error: null, delivery: 'pending', again: 'send', answers: [] };

const RETRY_MS = 2_000;
const RENEW_GAP_MS = 60_000;
const STARTING_MS = 30_000;
const FAILURES_MAX = 5;
const FIRST_READ = Number.MAX_SAFE_INTEGER;
const UNREACHED = 'The agent could not be reached.';
const FILES_FAILED = 'The files did not reach the agent.';

export const replyGoing = (live: LiveTurn): boolean => live.phase === 'starting' || live.phase === 'live';

export const replyHolds = (live: LiveTurn): boolean => live.phase === 'idle' || live.phase === 'uploading' || replyGoing(live) || (live.phase === 'done' && live.delivery === 'pending');

export const replyStoppable = (live: LiveTurn): boolean => replyGoing(live) || live.phase === 'waiting';

export const replyEnded = (live: LiveTurn): boolean => live.phase === 'missing' || (live.phase === 'failed' && live.again === 'send') || (live.phase === 'done' && live.delivery === 'failed');

type NoteKind = 'placeholder' | 'stopError' | 'waiting' | 'unsaved' | 'tryAgain' | 'none';

const unsettled = (live: LiveTurn, last: boolean): boolean => live.phase === 'idle' || live.phase === 'uploading' || (!last && replyEnded(live));

export function noteKind(live: LiveTurn, last: boolean, stopError: string | null): NoteKind {
  if (unsettled(live, last)) return 'placeholder';
  if (stopError !== null && replyStoppable(live)) return 'stopError';
  if (live.phase === 'waiting') return 'waiting';
  if (live.phase === 'done' && live.delivery === 'failed') return 'unsaved';
  return live.phase === 'missing' || live.phase === 'failed' ? 'tryAgain' : 'none';
}

export function dockState(live: LiveTurn, watched: boolean, queue: boolean, reads = false): { waiting: boolean; stoppable: boolean } {
  return { waiting: !queue && watched && replyHolds(live), stoppable: watched && !reads && replyStoppable(live) };
}

interface WatchOptions {
  api: TurnApi;
  host: string;
  chat: string;
  message: string;
  agent?: string;
  sentAt: number;
  ticket: () => string;
  choice?: () => TurnChoice;
  streams?: () => boolean;
  onChange: (turn: LiveTurn) => void;
  onDone: (delivery: Delivery) => void;
  onStopFailed: (error: string) => void;
  onStopped?: () => void;
  onDropped?: () => void;
  onRefused?: () => void;
  signal: AbortSignal;
}

function filesFailed(err: unknown): string {
  const reason = queryError(err, '');
  return reason === '' ? FILES_FAILED : `${FILES_FAILED} ${reason}`;
}

const waitingIn = (view: TurnView, message: string): boolean => view.answers !== null && !view.answers.includes(message);

function phaseOf(view: TurnView, message: string): LivePhase {
  if (view.done) return 'done';
  return waitingIn(view, message) ? 'waiting' : 'live';
}

export class TurnWatch {
  private after = FIRST_READ;
  private parts: ChatPart[] = [];
  private answers: string[] = [];
  private failures = 0;
  private ticket: string | null = null;
  private renewedAt = 0;
  private known = false;
  private stopWanted = false;
  private stopSent = false;
  private noStream = false;

  constructor(private readonly opts: WatchOptions) {}

  requestStop(): void {
    this.stopWanted = true;
    this.sendStop();
  }

  private get held(): string {
    return heldAs(this.opts.message, this.opts.agent);
  }

  private currentTicket(): string {
    return this.ticket ?? this.opts.ticket();
  }

  private sendStop(): void {
    if (!this.known || !this.stopWanted || this.stopSent) return;
    this.stopSent = true;
    this.opts.api.stop(this.opts.host, this.opts.message, this.currentTicket()).then(
      () => { this.opts.onStopped?.(); },
      (err: unknown) => {
        this.stopSent = false;
        this.stopWanted = false;
        if (!this.opts.signal.aborted) this.opts.onStopFailed(queryError(err, 'The reply was not stopped.'));
      },
    );
  }

  private show(turn: Partial<LiveTurn>): void {
    if (!this.opts.signal.aborted) this.opts.onChange({ ...IDLE_TURN, parts: this.parts.map(startedPart), answers: this.answers, ...turn });
  }

  private failed(err: unknown, again: TryAgain, fallback = UNREACHED): false {
    this.show({ phase: 'failed', error: queryError(err, fallback), again });
    return false;
  }

  private handOptions(): HandOptions {
    const { api, host, chat, message, agent, choice } = this.opts;
    return { api, host, chat, message, agent, ...(choice === undefined ? {} : { choice }) };
  }

  private hand(): Promise<boolean> | null {
    const { chat, agent } = this.opts;
    const send = takeSend(this.held);
    if (send !== null) return inOrder(heldAs(chat, agent), () => this.follow(new Handing(this.handOptions(), send)));
    const handing = handingOf(this.held);
    return handing === null ? null : this.follow(handing);
  }

  private async follow(handing: Handing): Promise<boolean> {
    const show = (): void => { this.show({ phase: handing.phase }); };
    handing.follower = { show, keeps: () => this.stopWanted || !this.opts.signal.aborted };
    this.answers = [this.opts.message];
    show();
    try {
      const { queued } = await handing.done;
      this.known = true;
      if (queued) this.answers = [];
      this.show({ phase: queued ? 'waiting' : 'live' });
      this.sendStop();
      return true;
    } catch (err) {
      return this.notHanded(err, handing.phase === 'uploading');
    }
  }

  private notHanded(err: unknown, files: boolean): boolean {
    if (!files && !busyChat(err)) return this.failed(err, 'send');
    this.show(files ? { phase: 'failed', error: filesFailed(err), again: 'send' } : { phase: 'idle' });
    return !files;
  }

  private async refused(err: unknown): Promise<boolean> {
    if (err instanceof NotFoundError) return this.known ? this.dropped() : this.notYet();
    if (err instanceof ForbiddenError && Date.now() - this.renewedAt > RENEW_GAP_MS) return this.renew();
    if (err instanceof ForbiddenError && this.opts.onRefused !== undefined) return this.giveUp(this.opts.onRefused);
    this.failures += 1;
    if (this.failures > FAILURES_MAX || err instanceof ForbiddenError) return this.failed(err, 'watch');
    await pause(RETRY_MS);
    return true;
  }

  private async notYet(): Promise<boolean> {
    const handed = this.hand();
    if (handed !== null) return handed;
    if (Date.now() - this.opts.sentAt > STARTING_MS && !uploadsRunning(this.held)) {
      this.show({ phase: 'missing', again: 'send' });
      return false;
    }
    await pause(RETRY_MS);
    return true;
  }

  private giveUp(refused: () => void): false {
    if (!this.opts.signal.aborted) refused();
    return false;
  }

  private dropped(): false {
    this.opts.onDropped?.();
    this.show({ phase: 'missing', again: 'send' });
    return false;
  }

  private async renew(): Promise<boolean> {
    this.renewedAt = Date.now();
    try {
      this.ticket = await this.opts.api.renew(this.opts.chat, this.opts.agent);
      return true;
    } catch (err) {
      return this.failed(err, 'watch', 'metro.box did not answer.');
    }
  }

  private take(view: TurnView): boolean {
    this.failures = 0;
    if (view.parts !== null) this.parts = view.parts;
    for (const event of view.events) this.parts = applyTurnEvent(this.parts, event);
    this.after = view.seq;
    if (view.answers !== null) this.answers = view.answers;
    if (!view.done) {
      this.known = true;
      this.sendStop();
    }
    const finished = view.done && view.delivery !== 'pending';
    this.show({ phase: phaseOf(view, this.opts.message), state: view.state, error: view.error, delivery: view.delivery });
    if (finished) this.opts.onDone(view.delivery);
    return !finished;
  }

  private async poll(): Promise<boolean> {
    return this.take(await bounded(this.opts.signal, (signal) => this.opts.api.poll(this.opts.host, this.opts.message, this.currentTicket(), this.after, signal)));
  }

  private stream(read: NonNullable<TurnApi['stream']>): Promise<boolean> {
    const open = (handlers: StreamHandlers<TurnView>): Promise<void> => read(this.opts.host, this.opts.message, this.currentTicket(), this.after, this.opts.signal, handlers);
    return streamed({ open, take: (view) => this.take(view), retryMs: RETRY_MS, noStream: () => { this.noStream = true; } });
  }

  private next(): Promise<boolean> {
    const read = this.opts.api.stream;
    return read !== undefined && !this.noStream && this.opts.streams?.() === true ? this.stream(read) : this.poll();
  }

  async run(): Promise<void> {
    if ((await this.hand()) === false) return;
    let going = true;
    while (going && !this.opts.signal.aborted) {
      try {
        going = await this.next();
      } catch (err) {
        going = !this.opts.signal.aborted && (await this.refused(err));
      }
    }
  }
}

export interface Pending {
  id: string;
  at: number;
}

export interface Seat {
  agent: string;
  say: (text: string) => Promise<unknown>;
}

export interface LiveReply {
  live: LiveTurn;
  stopping: boolean;
  stopError: string | null;
  stop: () => void;
}

export const NO_SEAT: Partial<Seat> = {};

const NOTHING: { id: string | null; at: number } = { id: null, at: 0 };

interface Shown {
  key: string;
  live: LiveTurn;
}

const turnKey = (host: string | null, message: string | null, at: number, attempt: number, reads: boolean): string => `${host ?? ''}:${message ?? ''}:${String(at)}:${String(attempt)}:${reads ? 'reads' : 'writes'}`;

const watchingOf = (reads: boolean, host: string): Pick<WatchOptions, 'api' | 'onRefused'> => (reads ? { api: WATCH_API, onRefused: () => { refuseWatch(host); } } : { api: TURN_API });

export function useLiveTurn(host: string | null, chat: string, pending: Pending | null, ticket: string, attempt: number, streams: boolean, reads: boolean, { agent, say: sayAs }: Partial<Seat>): LiveReply {
  const client = useQueryClient();
  const [shown, setShown] = useState<Shown | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const watch = useRef<TurnWatch | null>(null);
  const current = useRef(ticket);
  current.current = ticket;
  const streaming = useRef(streams);
  streaming.current = streams;
  const say = useRef(sayAs);
  say.current = sayAs;
  const { id: message, at } = pending ?? NOTHING;
  const key = turnKey(host, message, at, attempt, reads);
  useEffect(() => {
    setStopping(false);
    setStopError(null);
    if (host === null || message === null) return undefined;
    const control = new AbortController();
    const reread = (): void => {
      refreshChat(client, chat)
        .then(() => refreshChats(client))
        .catch(logError('chat refresh'));
    };
    const onDone = (delivery: Delivery): void => {
      reread();
      if (delivery !== 'saved') return;
      const goOn = say.current ?? ((text: string): Promise<unknown> => sendChatMessage(client, host, chat, text));
      for (const text of takeGoOns(heldAs(message, agent))) goOn(text).catch(logError('chat go on'));
    };
    const onStopFailed = (error: string): void => {
      setStopping(false);
      setStopError(error);
    };
    const onChange = (live: LiveTurn): void => { setShown({ key, live }); };
    const created = new TurnWatch({ ...watchingOf(reads, host), host, chat, message, agent, sentAt: at, ticket: () => current.current, choice: choiceIn(chat, agent), streams: () => streaming.current, onChange, onDone, onStopFailed, onStopped: reread, onDropped: reread, signal: control.signal });
    watch.current = created;
    created.run().catch(logError('chat turn'));
    return () => {
      control.abort();
      if (watch.current === created) watch.current = null;
    };
  }, [client, host, chat, message, agent, at, key, reads]);
  const stop = (): void => {
    setStopping(true);
    setStopError(null);
    watch.current?.requestStop();
  };
  return { live: shown?.key === key ? shown.live : IDLE_TURN, stopping, stopError, stop };
}
