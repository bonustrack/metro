import { createContext, useContext, useMemo, useState } from 'react';
import { useQuery, useQueryClient, type QueryKey, type UseQueryResult } from '@tanstack/react-query';
import type { ChatFile } from '@metro-labs/core/chat';
import type { ChatFileRead, ChatFileSize } from '@metro-labs/client/api/chat-files';
import { ForbiddenError, NotFoundError } from '@metro-labs/client/api/client';
import { viewTicket, watchTicket } from '@metro-labs/client/api/chats';
import { fetchHeld, saveHeld, type Held } from '../../lib/chat-file-view.js';
import type { UploadState } from '../../lib/chat-uploads.js';
import { refuseWatch } from '../../lib/chat-watch.js';
import { orgKey, queryError } from '../../lib/queries.js';

export interface FileSource {
  host: string | null;
  chat: string;
  title?: string;
  leaves?: boolean;
  ticket: () => string;
  renew?: (chat: string) => Promise<string>;
  refused?: () => void;
  waiting?: boolean;
}

export const ChatFileContext = createContext<FileSource>({ host: null, chat: '', ticket: () => '' });

export const readsFiles = (source: FileSource): boolean => source.host !== null || source.waiting === true;

export function useFileSource(host: string | null, chat: string, ticket: () => string, reads: boolean, waiting = false, title = ''): FileSource {
  return useMemo(() => {
    if (!reads) return { host, chat, title, ticket };
    const refused = (): void => {
      if (host !== null) refuseWatch(host);
    };
    return { host, chat, title, ticket, renew: watchTicket, refused, waiting };
  }, [host, chat, title, ticket, reads, waiting]);
}

export const NOT_SENT = 'Not sent.';

export function goneWords(settled: boolean, state: UploadState | null): string {
  if (state === 'unsent') return NOT_SENT;
  return settled ? "No longer on the agent's server." : "Not on the agent's server yet.";
}

const RETRIED_BYTES_MAX = 1024 * 1024;

async function readAgain(source: FileSource, host: string, file: ChatFile, read: ChatFileRead): Promise<Held> {
  try {
    return await fetchHeld(host, source.chat, file, await (source.renew ?? viewTicket)(source.chat), read);
  } catch (err) {
    if (err instanceof ForbiddenError) source.refused?.();
    throw err;
  }
}

async function readFile(source: FileSource, file: ChatFile, read: ChatFileRead): Promise<Held> {
  if (source.host === null) throw new Error('This agent has no server.');
  try {
    return await fetchHeld(source.host, source.chat, file, source.ticket(), read);
  } catch (err) {
    if (!(err instanceof ForbiddenError)) throw err;
    return readAgain(source, source.host, file, read);
  }
}

const fileKey = (source: FileSource, file: ChatFile, settled: boolean, size: ChatFileSize = 'original'): QueryKey => orgKey('chat-file', source.host ?? '', source.chat, file.id, settled ? 'settled' : 'open', ...(size === 'preview' ? [size] : []));

export function useFileHeld(file: ChatFile, wanted: boolean, settled: boolean, size: ChatFileSize = 'original'): UseQueryResult<Held> {
  const source = useContext(ChatFileContext);
  return useQuery({
    queryKey: fileKey(source, file, settled, size),
    queryFn: ({ signal }) => readFile(source, file, { size, signal }),
    enabled: wanted && source.waiting !== true,
    staleTime: Infinity,
    networkMode: 'offlineFirst',
    retry: (count, err) => !(err instanceof NotFoundError) && count < 2 && (size === 'preview' || file.size <= RETRIED_BYTES_MAX),
  });
}

export const fileProblem = (err: unknown, settled: boolean, state: UploadState | null): string =>
  err instanceof NotFoundError ? goneWords(settled, state) : queryError(err, 'The file could not be opened.');

export interface FileSave {
  ready: boolean;
  busy: boolean;
  problem: string | null;
  save: () => void;
}

export function useFileSave(file: ChatFile, settled: boolean, state: UploadState | null): FileSave {
  const source = useContext(ChatFileContext);
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = (): void => {
    setBusy(true);
    setProblem(null);
    client
      .fetchQuery({ queryKey: fileKey(source, file, settled), queryFn: ({ signal }) => readFile(source, file, { first: true, signal }), staleTime: Infinity })
      .then((held) => saveHeld(held, file))
      .catch((err: unknown) => { setProblem(fileProblem(err, settled, state)); })
      .finally(() => { setBusy(false); });
  };
  return { ready: source.host !== null, busy, problem, save };
}
