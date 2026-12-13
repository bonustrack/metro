import { createContext, useContext, useRef, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ChatFile } from '@metro-labs/core/chat';
import { fetchChatFile } from '@metro-labs/client/api/chat-files';
import { ForbiddenError, NotFoundError } from '@metro-labs/client/api/client';
import { viewTicket } from '@metro-labs/client/api/chats';
import { saveChatFile } from '../../lib/chat-file-view.js';
import type { UploadState } from '../../lib/chat-uploads.js';
import { orgKey, queryError } from '../../lib/queries.js';

export interface FileSource {
  host: string | null;
  chat: string;
  ticket: string;
}

export const ChatFileContext = createContext<FileSource>({ host: null, chat: '', ticket: '' });

export const NOT_SENT = 'Not sent.';

export function goneWords(settled: boolean, state: UploadState | null): string {
  if (state === 'unsent') return NOT_SENT;
  return settled ? "No longer on the agent's server." : "Not on the agent's server yet.";
}

async function readFile(source: FileSource, file: string, ticket: () => string, first = false): Promise<Blob> {
  if (source.host === null) throw new Error('This agent has no server.');
  try {
    return await fetchChatFile(source.host, source.chat, file, ticket(), first);
  } catch (err) {
    if (!(err instanceof ForbiddenError)) throw err;
    return fetchChatFile(source.host, source.chat, file, await viewTicket(source.chat), first);
  }
}

function useTicket(): { source: FileSource; ticket: () => string } {
  const source = useContext(ChatFileContext);
  const current = useRef(source.ticket);
  current.current = source.ticket;
  return { source, ticket: () => current.current };
}

export function useFileBlob(file: ChatFile, wanted: boolean, settled: boolean): UseQueryResult<Blob> {
  const { source, ticket } = useTicket();
  return useQuery({
    queryKey: orgKey('chat-file', source.host ?? '', source.chat, file.id, settled ? 'settled' : 'open'),
    queryFn: () => readFile(source, file.id, ticket),
    enabled: wanted,
    staleTime: Infinity,
    retry: (count, err) => !(err instanceof NotFoundError) && count < 2,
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
  const { source, ticket } = useTicket();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = (): void => {
    setBusy(true);
    setProblem(null);
    readFile(source, file.id, ticket, true)
      .then((blob) => saveChatFile(blob, file))
      .catch((err: unknown) => { setProblem(fileProblem(err, settled, state)); })
      .finally(() => { setBusy(false); });
  };
  return { ready: source.host !== null, busy, problem, save };
}
