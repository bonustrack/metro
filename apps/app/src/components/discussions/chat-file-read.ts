import { createContext, useContext, useState } from 'react';
import { useQuery, useQueryClient, type QueryKey, type UseQueryResult } from '@tanstack/react-query';
import type { ChatFile } from '@metro-labs/core/chat';
import { ForbiddenError, NotFoundError } from '@metro-labs/client/api/client';
import { viewTicket } from '@metro-labs/client/api/chats';
import { fetchHeld, saveHeld, type Held } from '../../lib/chat-file-view.js';
import type { UploadState } from '../../lib/chat-uploads.js';
import { orgKey, queryError } from '../../lib/queries.js';

export interface FileSource {
  host: string | null;
  chat: string;
  ticket: () => string;
}

export const ChatFileContext = createContext<FileSource>({ host: null, chat: '', ticket: () => '' });

export const NOT_SENT = 'Not sent.';

export function goneWords(settled: boolean, state: UploadState | null): string {
  if (state === 'unsent') return NOT_SENT;
  return settled ? "No longer on the agent's server." : "Not on the agent's server yet.";
}

const RETRIED_BYTES_MAX = 1024 * 1024;

async function readFile(source: FileSource, file: ChatFile, first = false, signal?: AbortSignal): Promise<Held> {
  if (source.host === null) throw new Error('This agent has no server.');
  try {
    return await fetchHeld(source.host, source.chat, file, source.ticket(), first, signal);
  } catch (err) {
    if (!(err instanceof ForbiddenError)) throw err;
    return fetchHeld(source.host, source.chat, file, await viewTicket(source.chat), first, signal);
  }
}

const fileKey = (source: FileSource, file: ChatFile, settled: boolean): QueryKey => orgKey('chat-file', source.host ?? '', source.chat, file.id, settled ? 'settled' : 'open');

export function useFileHeld(file: ChatFile, wanted: boolean, settled: boolean): UseQueryResult<Held> {
  const source = useContext(ChatFileContext);
  return useQuery({
    queryKey: fileKey(source, file, settled),
    queryFn: ({ signal }) => readFile(source, file, false, signal),
    enabled: wanted,
    staleTime: Infinity,
    retry: (count, err) => !(err instanceof NotFoundError) && count < 2 && file.size <= RETRIED_BYTES_MAX,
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
      .fetchQuery({ queryKey: fileKey(source, file, settled), queryFn: ({ signal }) => readFile(source, file, true, signal), staleTime: Infinity })
      .then((held) => saveHeld(held, file))
      .catch((err: unknown) => { setProblem(fileProblem(err, settled, state)); })
      .finally(() => { setBusy(false); });
  };
  return { ready: source.host !== null, busy, problem, save };
}
