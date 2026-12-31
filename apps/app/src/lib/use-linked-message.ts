import { useEffect, useState } from 'react';
import type { ChatHistory } from '@metro-labs/client/api/chat-history';
import { useAskedTurn } from './message-link.js';
import type { EarlierMessages } from './use-earlier-messages.js';
import { useStable } from './use-stable.js';

const LIT_MS = 2_500;
const NOTICE_MS = 8_000;

export type LinkState = 'here' | 'reading' | 'failed' | 'missing';

interface Asked {
  message: string | null;
  turn: number;
  over: boolean;
}

interface Linked {
  message: string | undefined;
  worker: string | undefined;
}

export function askedNow(asked: Asked, { message, worker }: Linked, turn: number): Asked {
  if (message !== undefined) return message !== asked.message || turn > asked.turn ? { message, turn, over: false } : asked;
  return worker === undefined && asked.message !== null ? { message: null, turn: asked.turn, over: true } : asked;
}

export function linkState(message: string, { history, more, error }: Pick<EarlierMessages, 'history' | 'more' | 'error'>, fetching: boolean): LinkState {
  if (history.messages.some((one) => one.id === message)) return 'here';
  if (fetching || (more && error === null)) return 'reading';
  return error === null ? 'missing' : 'failed';
}

export function useLinkedMessage(link: Linked, earlier: EarlierMessages, fetching: boolean, onHere: (message: string, history: ChatHistory) => void): { state: LinkState | null; lit: string | null } {
  const turn = useAskedTurn(link.message);
  const [asked, setAsked] = useState<Asked>({ message: null, turn: 0, over: true });
  const next = askedNow(asked, link, turn);
  if (next !== asked) setAsked(next);
  const target = asked.over ? null : asked.message;
  const state = target === null ? null : linkState(target, earlier, fetching);
  const { history, more, error, read, retry } = earlier;
  const reading = state === 'reading' && more && error === null;
  const show = useStable(() => { if (target !== null) onHere(target, history); });
  useEffect(retry, [asked, retry]);
  useEffect(() => (reading ? read() : undefined), [reading, read]);
  useEffect(() => { if (state === 'here') show(); }, [asked, state, show]);
  useEffect(() => {
    if (state === null || state === 'reading') return undefined;
    const timer = setTimeout(() => { setAsked((now) => ({ ...now, over: true })); }, state === 'here' ? LIT_MS : NOTICE_MS);
    return () => { clearTimeout(timer); };
  }, [asked, state]);
  return { state, lit: state === 'here' ? target : null };
}
