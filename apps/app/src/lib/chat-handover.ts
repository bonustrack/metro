import { useEffect } from 'react';
import type { ChatFile } from '@metro-labs/core/chat';
import { uploadChatFile, type ChatFileBody } from '@metro-labs/client/api/chat-files';
import { ForbiddenError, HttpError } from '@metro-labs/client/api/client';
import { pollTurn, sendTurn, stopTurn, streamTurn, type TurnChoice, type TurnStart } from '@metro-labs/client/api/chat-turns';
import { retryTicket, viewTicket } from '@metro-labs/client/api/chats';
import { chatChoiceOf } from './chat-choice.js';
import { hasSend, heldAs, leaveForWatch, leftForWatch, leftInChat, takeSend, useSendsVersion, type Send } from './chat-sends.js';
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
  agent?: string;
  choice?: () => TurnChoice;
}

const heldBy = ({ message, agent }: HandOptions): string => heldAs(message, agent);

const chainOf = ({ chat, agent }: HandOptions): string => heldAs(chat, agent);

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
  withFreshTicket(ticket, () => opts.api.resend(opts.chat, opts.message, opts.agent), run);

async function uploadFiles(opts: HandOptions, send: Send): Promise<{ ticket: string; lost: string[] }> {
  let ticket = send.ticket;
  const put = async (file: ChatFile, body: ChatFileBody): Promise<void> => {
    try {
      ticket = (await renewing(opts, ticket, (current) => opts.api.upload(opts.host, opts.message, file.id, current, body))).ticket;
    } catch (err) {
      if (!busyChat(err)) throw err;
    }
  };
  const { lost } = await uploadAll(heldBy(opts), send.files, put);
  return { ticket, lost };
}

async function startTurn(opts: HandOptions, send: Send, ticket: string): Promise<TurnStart> {
  const choice = opts.choice?.() ?? {};
  const start = (current: string): Promise<TurnStart> => opts.api.send(opts.host, current, send.text, choice, send.context ?? null);
  if (send.files.length === 0 && send.tried !== true) return start(ticket);
  return (await renewing(opts, ticket, start)).value;
}

interface Follower {
  show: () => void;
  keeps: () => boolean;
}

const handings = new Map<string, Handing>();

export class Handing {
  phase: 'uploading' | 'starting';
  follower: Follower | null = null;
  readonly done: Promise<TurnStart>;

  constructor(private readonly opts: HandOptions, private readonly send: Send) {
    this.phase = send.files.length === 0 ? 'starting' : 'uploading';
    handings.set(heldBy(opts), this);
    this.done = this.run();
  }

  private async run(): Promise<TurnStart> {
    const { opts, send } = this;
    let uploaded: { ticket: string; lost: string[] } = { ticket: send.ticket, lost: [] };
    try {
      if (send.files.length > 0) uploaded = await uploadFiles(opts, send);
      this.phase = 'starting';
      this.follower?.show();
      const started = await startTurn(opts, send, uploaded.ticket);
      settleUploads(heldBy(opts), send.files, uploaded.lost);
      return started;
    } catch (err) {
      if (this.follower?.keeps() !== true) leaveForWatch(chainOf(opts), heldBy(opts), { ...send, ticket: uploaded.ticket });
      throw err;
    } finally {
      handings.delete(heldBy(opts));
    }
  }
}

export const handingOf = (message: string): Handing | null => handings.get(message) ?? null;

export const beingHanded = (message: string): boolean => hasSend(message) || handings.has(message);

async function handNow(opts: HandOptions): Promise<void> {
  const send = leftInChat(chainOf(opts)) ? null : takeSend(heldBy(opts));
  if (send !== null) await new Handing(opts, send).done;
}

export const handQueued = (opts: HandOptions): Promise<void> => inOrder(chainOf(opts), () => handNow(opts));

async function filesOnly(opts: HandOptions): Promise<void> {
  const send = takeSend(heldBy(opts));
  if (send === null || send.files.length === 0) return;
  const { lost } = await uploadFiles(opts, send);
  settleUploads(heldBy(opts), send.files, lost);
}

const handAside = (opts: HandOptions): Promise<void> => inOrder(chainOf(opts), () => filesOnly(opts));

export const choiceIn = (chat: string, agent?: string): (() => TurnChoice) => () => (agent === undefined ? chatChoiceOf(chat) : {});

export function handSent(host: string, chat: string, message: string, aside = false, agent?: string): void {
  const hand = aside ? handAside : handQueued;
  hand({ api: TURN_API, host, chat, message, agent, choice: choiceIn(chat, agent) }).catch(logError('chat hand-off'));
}

export function useHandOver(on: boolean, host: string | null, chat: string, later: readonly string[], agent?: string): void {
  const version = useSendsVersion();
  const waiting = later.join(' ');
  useEffect(() => {
    if (!on || host === null || waiting === '') return;
    for (const message of waiting.split(' ')) {
      if (leftForWatch(heldAs(message, agent))) return;
      if (hasSend(heldAs(message, agent))) handSent(host, chat, message, false, agent);
    }
  }, [on, host, chat, waiting, version, agent]);
}
