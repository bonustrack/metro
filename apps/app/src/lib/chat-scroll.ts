import { useEffect } from 'react';

export const useAwayFromBottom = (): boolean => false;

export function scrollChatToBottom(): void {
  return undefined;
}

export function useStickToBottom(change: unknown): void {
  useEffect(() => undefined, [change]);
}
