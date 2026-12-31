import { messageOfUrl } from '@metro-labs/core/chat-links';
import { location } from '@metro-labs/client/platform';
import { routeHash, routeSelection } from '@metro-labs/client/route';
import { isOpenPage } from './app-link.js';
import { createStore } from './store.js';

const asked = createStore<{ message: string | null; turn: number }>(() => ({ message: null, turn: 0 }));

export const messageLink = (chat: string, message: string): string => `${location().origin()}/${routeHash({ kind: 'chat', id: chat, message })}`;

export const linkedMessage = (href: string): string | null => (messageOfUrl(href) === null ? null : href.slice(href.indexOf('#')));

export function askMessage(hash: string): boolean {
  const selection = routeSelection(hash);
  if (selection.kind !== 'chat' || selection.message === undefined) return false;
  asked.set({ message: selection.message, turn: asked.get().turn + 1 });
  return isOpenPage(hash);
}

export function useAskedTurn(message: string | undefined): number {
  const last = asked.use();
  return last.message === message ? last.turn : 0;
}
