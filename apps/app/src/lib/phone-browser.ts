import { useEffect, useSyncExternalStore } from 'react';
import { Keyboard } from 'react-native';
import { phoneBrowserUrl, streamRefused } from '@metro-labs/client/api/chat-turns';
import { viewTicket, type Chat } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { PhoneIo } from '@metro-labs/client/phone/driven';
import { PhoneLink, type LinkState } from '@metro-labs/client/phone/link';
import { Phone, type PhoneView } from '@metro-labs/client/phone/phone';
import { Sites } from '@metro-labs/client/phone/sites';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { BROWSER_CURSOR_MS } from '@metro-labs/core/browser';
import type { Conversation } from './chat-conversation.js';
import { pause } from './chat-live.js';
import { phonePage } from './phone-page.js';
import { mayDrivePhone, phoneCall, seenCapture } from './phone-state.js';
import { createStore } from './store.js';

const SHOW_MS = 400;
const CLEAR_MS = 50;
let serial = 0;

interface PageHandle {
  inject: (code: string) => void;
  go: (how: 'back' | 'forward') => void;
  tag: () => number | null;
}

interface PhoneChat {
  id: string;
  host: string;
  agent: string;
  name: string;
  me: string;
}

export interface PhoneSession {
  serial: number;
  chat: PhoneChat;
  phone: Phone;
  link: PhoneLink;
  pages: Map<string, PageHandle>;
}

export interface PhoneStage {
  session: PhoneSession;
  state: LinkState;
  why: string;
  full: boolean;
}

const stage = createStore<PhoneStage | null>(() => null);

const filming = createStore(() => false);

export const usePhoneFilming = filming.use;

export const usePhoneStage = stage.use;

export const usePhonePlace = (): 'none' | 'full' | 'bar' => {
  const now = stage.use();
  return now === null ? 'none' : now.full ? 'full' : 'bar';
};

export function usePhoneView({ phone }: PhoneSession): PhoneView {
  const read = (): PhoneView => phone.view;
  return useSyncExternalStore(phone.subscribe, read, read);
}

export function showPhoneBrowser(full: boolean): void {
  const now = stage.get();
  if (now !== null) stage.set({ ...now, full });
}

const isFull = (): boolean => stage.get()?.full !== false;

async function withoutCursor<T>(full: boolean, take: () => Promise<T>): Promise<T> {
  filming.set(true);
  try {
    if (full) await pause(CLEAR_MS);
    return await take();
  } finally {
    filming.set(false);
  }
}

function ioOf(pages: PhoneSession['pages']): PhoneIo {
  const show = (full: boolean): Promise<void> => {
    showPhoneBrowser(full);
    return full ? pause(SHOW_MS) : Promise.resolve();
  };
  const tagOf = (tab: string): number | null => pages.get(tab)?.tag() ?? null;
  return {
    inject: (tab, code) => { pages.get(tab)?.inject(code); },
    go: (tab, how) => { pages.get(tab)?.go(how); },
    capture: (tab, ask) => {
      const full = isFull();
      return withoutCursor(full, () => seenCapture(async () => {
        const tag = tagOf(tab);
        return tag === null || phonePage === null ? null : await phonePage.capture(tag, ask);
      }, full, show));
    },
    arrive: () => (isFull() ? pause(BROWSER_CURSOR_MS) : Promise.resolve()),
    touch: async (tab, path, holdMs) => {
      const tag = tagOf(tab);
      return tag !== null && phonePage !== null && await phonePage.touch(tag, path, holdMs);
    },
  };
}

export function closePhoneBrowser(): void {
  const now = stage.get();
  if (now === null) return;
  now.session.phone.interrupt('The person stopped the phone browser.');
  now.session.link.end('');
  stage.set(null);
}

function startPhoneBrowser(chat: PhoneChat): void {
  Keyboard.dismiss();
  closePhoneBrowser();
  const key = `metro.phone-browser.sites.${chat.me}.${chat.agent}`;
  const pages: PhoneSession['pages'] = new Map();
  const phone = new Phone(ioOf(pages), new Sites({ read: () => readItem(key), write: (text) => { writeItem(key, text); } }));
  const link = new PhoneLink({
    url: async () => phoneBrowserUrl(chat.host, await viewTicket(chat.id)),
    refused: streamRefused,
    run: (command) => phone.run(command),
    changed: (state, why) => {
      const now = stage.get();
      if (now?.session.link === link) stage.set({ ...now, state, why });
    },
  });
  stage.set({ session: { serial: ++serial, chat, phone, link, pages }, state: 'connecting', why: '', full: true });
  link.connect();
}

export const reopenPhoneBrowser = ({ chat }: PhoneSession): void => { startPhoneBrowser(chat); };

export function phoneOpener({ id, agent, access, guests }: Chat, { host, status }: Pick<Conversation, 'host' | 'status'>, name: string): (() => void) | undefined {
  const me = activeAccount()?.user.id;
  if (host === null || me === undefined || phonePage === null || !mayDrivePhone({ access, guests }, me, status)) return undefined;
  return () => {
    const now = stage.get();
    if (now !== null && now.state !== 'ended' && now.session.chat.id === id) showPhoneBrowser(true);
    else startPhoneBrowser({ id, agent, host, name, me });
  };
}

const answered = new Set<string>();

export function usePhoneCall({ id }: Chat, talk: Conversation, open: (() => void) | undefined): void {
  const call = phoneCall(talk, activeAccount()?.user.id);
  const turn = `${id} ${String(talk.liveSince)}`;
  useEffect(() => {
    if (call === 'none' || open === undefined || answered.has(turn)) return;
    const now = stage.get();
    const idle = now === null || now.state === 'ended';
    if (idle && call === 'made') return;
    answered.add(turn);
    if (idle) open();
  }, [call, turn, open]);
}

export async function clearPhoneData({ phone }: PhoneSession): Promise<void> {
  phone.interrupt('The person cleared the browsing data, so every tab was closed.');
  for (const { id } of phone.view.tabs) phone.close(id);
  await phonePage?.clear();
}
