import { applyTurnEvent, tokensOf, type ChatPart, type ReplyState } from '@metro-labs/core/chat';
import { pollTurn, streamRefused, streamTurn, type TurnView } from '@metro-labs/client/api/chat-turns';
import { ForbiddenError } from '@metro-labs/client/api/client';
import { pause } from './chat-live.js';
import type { LiveTurn } from './chat-turn.js';

const RETRY_MS = 1_500;
const FAILURES_MAX = 5;

function mergeView(parts: ChatPart[], view: TurnView): ChatPart[] {
  if (view.parts !== null) return view.parts;
  return view.events.reduce<ChatPart[]>((acc, event) => applyTurnEvent(acc, event), parts);
}

export interface TurnResult {
  parts: ChatPart[];
  state: ReplyState;
  error: string | null;
  tokens?: number;
}

interface WatchState {
  seq: number;
  parts: ChatPart[];
  useStream: boolean;
}

function applyTurnView(state: WatchState, turnId: string, view: TurnView, onLive: (next: LiveTurn) => void): TurnResult | null {
  state.parts = mergeView(state.parts, view);
  state.seq = view.seq;
  const answers = view.answers ?? [turnId];
  if (view.done) {
    const done: TurnResult = { parts: state.parts, state: view.state ?? 'done', error: view.error, ...tokensOf(view.tokens) };
    onLive({ phase: 'done', parts: state.parts, state: done.state, error: done.error, delivery: view.delivery, again: 'watch', answers });
    return done;
  }
  const phase = view.queued?.includes(turnId) === true ? 'waiting' : 'live';
  onLive({ phase, parts: state.parts, state: view.state, error: view.error, delivery: view.delivery, again: 'watch', answers });
  return null;
}

async function watchStep(host: string, turnId: string, ticket: string, state: WatchState, signal: AbortSignal, onLive: (next: LiveTurn) => void): Promise<TurnResult | null> {
  let done: TurnResult | null = null;
  const take = (view: TurnView): boolean => {
    done = applyTurnView(state, turnId, view, onLive);
    return done !== null;
  };
  if (state.useStream) {
    try {
      await streamTurn(host, turnId, ticket, state.seq, signal, { onView: take });
    } catch (err) {
      if (streamRefused(err) || signal.aborted) throw err;
      state.useStream = false;
    }
  } else {
    take(await pollTurn(host, turnId, ticket, state.seq, signal));
  }
  return done;
}

export async function watchTurn(
  host: string,
  turnId: string,
  getTicket: (force?: boolean) => Promise<string>,
  streams: boolean,
  signal: AbortSignal,
  onLive: (next: LiveTurn) => void,
): Promise<TurnResult> {
  const state: WatchState = { seq: 0, parts: [], useStream: streams };
  let failures = 0;
  let forceRenew = false;
  while (!signal.aborted) {
    try {
      const ticket = await getTicket(forceRenew);
      forceRenew = false;
      const done = await watchStep(host, turnId, ticket, state, signal, onLive);
      if (done !== null) return done;
      failures = 0;
    } catch (err) {
      if (signal.aborted) throw err;
      if (err instanceof ForbiddenError && !forceRenew) { forceRenew = true; continue; }
      failures += 1;
      if (failures >= FAILURES_MAX) throw err;
      await pause(RETRY_MS);
    }
  }
  return { parts: state.parts, state: 'stopped', error: null };
}
