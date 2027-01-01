import type { ChatFile, ChatPart } from '@metro-labs/core/chat';
import { log } from '@metro-labs/core/log';
import { shareIndexOf, shareOf, type ShareInput, type StoreInput } from './files.js';
import type { SentFiles } from './sent-files.js';
import type { Turn } from './turn.js';

const SHARE_MAX_MS = 60_000;
const HELD: ChatPart = { type: 'text', text: '' };

export type ShareCopy = (chat: string, message: string) => Promise<ChatFile>;

export interface ShareDeps {
  share?: (input: ShareInput) => Promise<ChatFile>;
  store?: (input: StoreInput) => Promise<ChatFile>;
}

const within = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('the shared file took too long to copy'));
    }, ms);
  });
  return Promise.race([work, late]).finally(() => {
    clearTimeout(timer);
  });
};

export function shareCopyOf(value: Record<string, unknown>, sent: SentFiles, deps: ShareDeps, ephemeral = false): ShareCopy | undefined {
  const { store, share } = deps;
  const file = sent.take(value);
  if (file !== null) return store === undefined ? undefined : (chat, message) => store({ ...file, chat, message, ...(ephemeral ? { ephemeral: true } : {}) });
  const shared = shareOf(value);
  return shared === null || share === undefined ? undefined : (chat, message) => share({ ...shared, chat, message, ...(ephemeral ? { ephemeral: true } : {}) });
}

export async function applyShare(turn: Turn | undefined, value: Record<string, unknown>, copy: ShareCopy | undefined, now: () => number): Promise<void> {
  const n = shareIndexOf(value);
  if (n === null || turn === undefined || turn.done) return;
  turn.apply({ t: 'part', n, part: HELD }, now());
  const copied = copy?.(turn.chat, turn.id);
  if (copied === undefined) return;
  try {
    const file = await within(copied, SHARE_MAX_MS);
    turn.apply({ t: 'part', n, part: { type: 'file', file } }, now());
    log.info({ turn: turn.id, bytes: file.size }, 'chat: the agent shared a file');
  } catch {
    log.warn({ turn: turn.id }, 'chat: a file the agent shared could not be copied, so it is left out');
  }
}
