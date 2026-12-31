import { useEffect, useState } from 'react';
import { focusManager } from '@tanstack/react-query';
import { browserSocketUrl, streamRefused } from '@metro-labs/client/api/chat-turns';
import { viewTicket, watchTicket } from '@metro-labs/client/api/chats';
import { browserCursor, type BrowserCursor } from '@metro-labs/core/browser';
import { isRecord } from '@metro-labs/core/is-record';
import { base64Of } from './skill-draft.js';

export interface BrowserSource {
  id: string;
  host: string;
  chat: string;
  reads: boolean;
}

interface Picture {
  title: string;
  url: string;
  image: string | null;
  cursor: BrowserCursor | null;
  status: 'Connecting' | 'Live' | 'Reconnecting' | 'Disconnected' | 'Ended';
}

const EMPTY: Picture = { title: '', url: '', image: null, cursor: null, status: 'Connecting' };

type Update = (change: Partial<Picture>) => void;

export function pictureText(data: string): Partial<Picture> {
  const value: unknown = JSON.parse(data);
  if (!isRecord(value)) return {};
  if (typeof value.title === 'string' && typeof value.url === 'string') return { title: value.title, url: value.url };
  const cursor = browserCursor(value.cursor);
  return cursor === null ? {} : { cursor };
}

function message(data: unknown, update: Update, socket: WebSocket): void {
  if (data instanceof ArrayBuffer) {
    update({ image: `data:image/jpeg;base64,${base64Of(new Uint8Array(data))}`, status: 'Live' });
    requestAnimationFrame(() => { if (socket.readyState === WebSocket.OPEN) socket.send('ok'); });
  } else if (typeof data === 'string') {
    update(pictureText(data));
  }
}

function follow({ host, chat, reads, id }: BrowserSource, update: Update): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let failures = 0;
  let socket: WebSocket | undefined;
  const retry = (code: number): void => {
    if (stopped) return;
    if (code === 1000 || code === 4003) {
      update({ ...EMPTY, status: 'Ended' });
      return;
    }
    if (code !== 4001) {
      failures += 1;
      update({ image: null, cursor: null, status: failures > 4 ? 'Disconnected' : 'Reconnecting' });
      if (failures > 4) return;
    }
    timer = setTimeout(start, code === 4001 ? 0 : failures * 1000);
  };
  const connect = async (): Promise<void> => {
    const ticket = await (reads ? watchTicket : viewTicket)(chat);
    if (stopped) return;
    const url = await browserSocketUrl(host, ticket, id);
    if (stopped) return;
    const ws = new WebSocket(url);
    socket = ws;
    ws.binaryType = 'arraybuffer';
    ws.onmessage = (event) => {
      if (stopped || ws !== socket) return;
      failures = 0;
      try { message(event.data, update, ws); } catch { ws.close(4002); }
    };
    ws.onclose = (event) => { retry(event.code); };
    ws.onerror = () => { ws.close(); };
  };
  function start(): void {
    connect().catch((err: unknown) => { retry(streamRefused(err) ? 4003 : 1006); });
  }
  start();
  return () => {
    stopped = true;
    clearTimeout(timer);
    socket?.close();
  };
}

export function useLiveBrowser({ id, host, reads, chat }: BrowserSource): Picture & { reconnect: () => void } {
  const [picture, setPicture] = useState(EMPTY);
  const [attempt, setAttempt] = useState(0);
  const [focused, setFocused] = useState(() => focusManager.isFocused());
  useEffect(() => focusManager.subscribe(setFocused), []);
  useEffect(() => {
    setPicture(EMPTY);
    if (!focused) return undefined;
    return follow({ id, host, reads, chat }, (change) => { setPicture((was) => ({ ...was, ...change })); });
  }, [id, host, reads, chat, focused, attempt]);
  return { ...picture, reconnect: () => { setAttempt((n) => n + 1); } };
}
