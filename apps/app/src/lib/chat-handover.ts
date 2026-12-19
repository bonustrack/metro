import { useEffect } from 'react';
import type { ChatFile } from '@metro-labs/core/chat';
import { uploadChatFile, type ChatFileBody } from '@metro-labs/client/api/chat-files';
import { ForbiddenError, HttpError } from '@metro-labs/client/api/client';
import { pollTurn, sendTurn, stopTurn, streamTurn, type TurnChoice, type TurnStart } from '@metro-labs/client/api/chat-turns';
import { retryTicket, viewTicket } from '@metro-labs/client/api/chats';
import { chatChoiceOf } from './chat-choice.js';
import { hasSend, leaveForWatch, leftForWatch, takeSend, useSendsVersion, type Send } from './chat-sends.js';
import { settleUploads, uploadAll } from './chat-uploads.js';
import { logError } from './log.js';

export interface TurnApi {
  send: typeof sendTurn;
  poll: typeof pollTurn;
  stream?: typeof streamTurn;
  stop: typeof stopTurn;
  renew: typeof viewTicket;
  upload: typeof uploadChatFile;
  resend: typeof retryTicket;
}

export const TURN_API: TurnApi = { send: sendTurn, poll: pollTurn, stream: streamTurn, stop: stopTurn, renew: viewTicket, upload: uploadChatFile, resend: retryTicket };

export interface HandOptions {
  api: TurnApi;
  host: string;
  chat: string;
  message: string;
  choice?: () => TurnChoice;
}

export const busyChat = (err: unknown): boolean => err instanceof HttpError && err.status === 409;

const CHAIN_WAIT_MS = 120_000;
const chains = new Map<string, Promise<unknown>>();

function settledOrLate(before: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, CHAIN_WAIT_MS);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    before.then(done, done);
  });
}

export function inOrder<T>(chat: string, work: () => Promise<T>): Promise<T> {
  const before = chains.get(chat);
  const next = (before === undefined ? Promise.resolve() : settledOrLate(before)).then(work);
  chains.set(chat, next);
  return next.finally(() => {
    if (chains.get(chat) === next) chains.delete(chat);
  });
}

export async function withFreshTicket<T>(ticket: string, renew: () => Promise<string>, run: (ticket: string) => Promise<T>): Promise<{ ticket: string; value: T }> {
  try {
    return { ticket, value: await run(ticket) };
  } catch (err) {
    if (!(err instanceof ForbiddenError)) throw err;
    const fresh = await renew();
    return { ticket: fresh, value: await run(fresh) };
  }
}

const renewing = <T>(opts: HandOptions, ticket: string, run: (ticket: string) => Promise<T>): Promise<{ ticket: string; value: T }> =>
  withFreshTicket(ticket, () => opts.api.resend(opts.chat, opts.message), run);

export async function uploadFiles(opts: HandOptions, send: Send): Promise<{ ticket: string; lost: string[] }> {
  let ticket = send.ticket;
  const put = async (file: ChatFile, body: ChatFileBody): Promise<void> => {
    try {
      ticket = (await renewing(opts, ticket, (current) => opts.api.upload(opts.host, opts.message, file.id, current, body))).ticket;
    } catch (err) {
      if (!busyChat(err)) throw err;
    }
  };
  const { lost } = await uploadAll(opts.message, send.files, put);
  return { ticket, lost };
}

export async function startTurn(opts: HandOptions, send: Send, ticket: string): Promise<TurnStart> {
  const choice = opts.choice?.() ?? {};
  const start = (current: string): Promise<TurnStart> => opts.api.send(opts.host, current, send.text, choice, send.context ?? null);
  if (send.files.length === 0) return start(ticket);
  return (await renewing(opts, ticket, start)).value;
}

async function handNow(opts: HandOptions): Promise<void> {
  const send = takeSend(opts.message);
  if (send === null) return;
  let ticket = send.ticket;
  try {
    const uploaded = send.files.length === 0 ? { ticket, lost: [] } : await uploadFiles(opts, send);
    ticket = uploaded.ticket;
    await startTurn(opts, send, ticket);
    settleUploads(opts.message, send.files, uploaded.lost);
  } catch (err) {
    leaveForWatch(opts.message, { ...send, ticket });
    throw err;
  }
}

export const handQueued = (opts: HandOptions): Promise<void> => inOrder(opts.chat, () => handNow(opts));

async function filesOnly(opts: HandOptions): Promise<void> {
  const send = takeSend(opts.message);
  if (send === null || send.files.length === 0) return;
  const { lost } = await uploadFiles(opts, send);
  settleUploads(opts.message, send.files, lost);
}

export const handAside = (opts: HandOptions): Promise<void> => inOrder(opts.chat, () => filesOnly(opts));

export function useHandOver(on: boolean, host: string | null, chat: string, later: readonly string[]): void {
  const version = useSendsVersion();
  const waiting = later.join(' ');
  useEffect(() => {
    if (!on || host === null || waiting === '') return;
    for (const message of waiting.split(' ')) {
      if (leftForWatch(message)) return;
      if (hasSend(message)) handQueued({ api: TURN_API, host, chat, message, choice: () => chatChoiceOf(chat) }).catch(logError('chat hand-off'));
    }
  }, [on, host, chat, waiting, version]);
}
