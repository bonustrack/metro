import { useCallback, useState } from 'react';
import { Platform } from 'react-native';
import { openExternal } from '../lib/open.js';
import { useQueryClient } from '@tanstack/react-query';
import { afterModelChange } from '../lib/model-queries.js';
import { useAction } from '../lib/use-action.js';

export async function inNewTab<T>(begin: () => Promise<T>, urlOf: (started: T) => string | null, blocked: (url: string) => void): Promise<T> {
  if (Platform.OS !== 'web') {
    const started = await begin();
    const url = urlOf(started);
    if (url !== null) openExternal(url);
    return started;
  }
  const tab = window.open('', '_blank');
  try {
    if (tab !== null) tab.opener = null;
    const started = await begin();
    const url = urlOf(started);
    if (url === null) tab?.close();
    else if (tab === null) blocked(url);
    else tab.location.assign(url);
    return started;
  } catch (err) {
    tab?.close();
    throw err;
  }
}

interface SignInTab<T> {
  starting: boolean;
  started: T | null;
  link: string | null;
  error: string | null;
  start: () => void;
  settle: (error: string | null) => void;
}

export function useSignInTab<T>(begin: () => Promise<T>, urlOf: (started: T) => string, fallback: string): SignInTab<T> {
  const { busy: starting, error, setError, run } = useAction();
  const [started, setStarted] = useState<T | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const start = (): void => {
    setLink(null);
    run(() => inNewTab(begin, urlOf, setLink).then((value) => {
      setStarted(() => value);
    }), fallback);
  };
  const settle = useCallback((message: string | null): void => {
    setStarted(null);
    setError(message);
  }, []);
  return { starting, started, link, error, start, settle };
}

export function useModelAction(onDone?: () => void): { busy: boolean; error: string | null; run: (job: () => Promise<unknown>, fallback: string) => void } {
  const client = useQueryClient();
  const { busy, error, run: act } = useAction();
  const run = (job: () => Promise<unknown>, fallback: string): void => {
    act(() => job().then(() => afterModelChange(client)).then(() => { onDone?.(); }), fallback);
  };
  return { busy, error, run };
}
