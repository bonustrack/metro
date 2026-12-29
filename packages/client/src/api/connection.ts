import { apiBase, timeoutSignal } from '../platform.js';

const PAGE_PROBE = 'https://metro.box/favicon.svg';
const CHECK_MS = 5_000;
const AGAIN_MS = 1_000;
const RETRY_MS = 3_000;

const listeners = new Set<() => void>();
let online = true;
let watching = false;
let checking: Promise<boolean> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;

export const isOnline = (): boolean => online;

export function subscribeOnline(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const answers = (url: string): Promise<boolean> =>
  fetch(url, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal: timeoutSignal(CHECK_MS) }).then(
    () => true,
    () => false,
  );

const anyAnswers = async (): Promise<boolean> => (await Promise.all([answers(`${apiBase()}/health`), answers(PAGE_PROBE)])).includes(true);

async function reaches(): Promise<boolean> {
  if (await anyAnswers()) return true;
  if (!online) return false;
  await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  return anyAnswers();
}

function stopRetry(): void {
  if (retry !== null) clearTimeout(retry);
  retry = null;
}

function settle(next: boolean): boolean {
  if (!watching) return true;
  stopRetry();
  if (!next)
    retry = setTimeout(() => {
      checkConnection().catch(() => undefined);
    }, RETRY_MS);
  if (next !== online) {
    online = next;
    for (const listener of [...listeners]) listener();
  }
  return next;
}

export function checkConnection(): Promise<boolean> {
  if (!watching) return Promise.resolve(true);
  checking ??= reaches()
    .then(settle)
    .finally(() => {
      checking = null;
    });
  return checking;
}

export function watchConnection(): () => void {
  watching = true;
  checkConnection().catch(() => undefined);
  return () => {
    settle(true);
    stopRetry();
    watching = false;
  };
}

export function untilOnline(): Promise<void> {
  if (online) return Promise.resolve();
  return new Promise((resolve) => {
    const leave = subscribeOnline(() => {
      if (!online) return;
      leave();
      resolve();
    });
  });
}

export async function whenOnline<T>(ask: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await ask();
    } catch (err) {
      if (await checkConnection()) throw err;
      await untilOnline();
    }
  }
}
