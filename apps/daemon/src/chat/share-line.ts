import type { ChatFile, ChatPart } from '@metro-labs/core/chat';
import { log } from '@metro-labs/core/log';
import { shareIndexOf, shareOf, type ShareInput } from './files.js';
import type { Turn } from './turn.js';

const SHARE_MAX_MS = 60_000;
const HELD: ChatPart = { type: 'text', text: '' };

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

export async function applyShare(turn: Turn, value: Record<string, unknown>, copy: ((input: ShareInput) => Promise<ChatFile>) | undefined, now: () => number): Promise<void> {
  const n = shareIndexOf(value);
  if (n === null || turn.done) return;
  turn.apply({ t: 'part', n, part: HELD }, now());
  const share = shareOf(value);
  const copied = share === null ? undefined : copy?.({ ...share, chat: turn.chat, message: turn.id });
  if (copied === undefined) return;
  try {
    const file = await within(copied, SHARE_MAX_MS);
    turn.apply({ t: 'part', n, part: { type: 'file', file } }, now());
    log.info({ turn: turn.id, bytes: file.size }, 'chat: the agent shared a file');
  } catch {
    log.warn({ turn: turn.id }, 'chat: a file the agent shared could not be copied, so it is left out');
  }
}
