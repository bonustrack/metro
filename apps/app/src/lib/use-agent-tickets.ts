import { useQuery } from '@tanstack/react-query';
import { agentTickets, type ChatPage } from '@metro-labs/client/api/chats';
import { orgKey } from './queries.js';

const FRESH_MS = 60_000;

export const useAgentTickets = (chat: string, agent: string): Pick<ChatPage, 'ticket' | 'watch'> | undefined =>
  useQuery({ queryKey: orgKey('chat-tickets', chat, agent), queryFn: () => agentTickets(chat, agent), staleTime: FRESH_MS, refetchInterval: FRESH_MS }).data;
