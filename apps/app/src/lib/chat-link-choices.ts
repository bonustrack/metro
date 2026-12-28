import { useMemo } from 'react';
import { chatLink, chatLinkLabel } from '@metro-labs/core/chat-links';
import type { ChatTitle } from '@metro-labs/client/api/chat-titles';
import { routeHash } from '@metro-labs/client/route';
import { useEveryChat } from './chat-queries.js';

export interface ChatLinkChoice {
  id: string;
  name: string;
  link: string;
}

export interface ChatPlaceOf {
  agent: string | null;
  project: string | null;
  chat?: string;
}

export function siblingChats(chats: readonly ChatTitle[], { agent, project, chat }: ChatPlaceOf): ChatLinkChoice[] {
  if (agent === null || project === null) return [];
  return chats
    .filter((one) => one.agent === agent && one.project === project && one.id !== chat)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ id, title }) => ({ id, name: chatLinkLabel(title), link: chatLink(routeHash({ kind: 'chat', id }), title) }));
}

export function useSiblingChats(agent: string | null, project: string | null, chat?: string): ChatLinkChoice[] {
  const chats = useEveryChat();
  return useMemo(() => siblingChats(chats, { agent, project, chat }), [chats, agent, project, chat]);
}
