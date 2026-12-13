import { useEffect, useState } from 'react';
import type { ChatFile } from '@metro-labs/core/chat';
import { fetchChatFile } from '@metro-labs/client/api/chat-files';

export type Held = Blob;

interface Shown {
  blob: Blob;
  uri: string | null;
}

const KEEP_LINK_MS = 60_000;

export const fetchHeld = (host: string, chat: string, file: ChatFile, ticket: string, first: boolean, signal?: AbortSignal): Promise<Held> => fetchChatFile(host, chat, file.id, ticket, first, signal);

export function useHeldUri(blob: Held | undefined): string | null | undefined {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    if (blob === undefined) return undefined;
    const uri = URL.createObjectURL(blob);
    setShown({ blob, uri });
    return () => {
      URL.revokeObjectURL(uri);
    };
  }, [blob]);
  return shown !== null && shown.blob === blob ? shown.uri : undefined;
}

export const usePlayUri = (...[held]: [Held | undefined, ChatFile]): string | null | undefined => useHeldUri(held);

export function saveChatFile(blob: Blob, file: ChatFile): Promise<void> {
  const uri = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = uri;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(uri);
  }, KEEP_LINK_MS);
  return Promise.resolve();
}

export const saveHeld = saveChatFile;
