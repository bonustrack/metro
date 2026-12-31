import type { Chat } from '@metro-labs/client/api/chats';
import { CHANNEL_SINCE } from '@metro-labs/client/api/chat-channel';
import { boxesOf, type Server, type ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { faceOf } from './chat-room.js';
import type { AgentChoice } from './chat-share.js';
import { useServersQuery, useServerStatuses } from './queries.js';

const NONE: Server[] = [];

const tooOld = (status: ServerStatus | undefined): boolean => olderThan(status?.version ?? null, CHANNEL_SINCE);

export function agentChoices(chat: Pick<Chat, 'agents'>, servers: Server[], statusOf: (host: string) => ServerStatus | undefined): AgentChoice[] {
  const inChat = (id: string): boolean => chat.agents.includes(id);
  const boxes = boxesOf(servers);
  const alone = chat.agents.length === 1;
  if (alone && boxes.some((box) => inChat(box.id) && tooOld(statusOf(box.host)))) return [];
  const ready = boxes.filter((box) => inChat(box.id) || !tooOld(statusOf(box.host)));
  if (alone && !ready.some((box) => !inChat(box.id))) return [];
  return ready.map((box) => ({ id: box.id, ...faceOf(box, box.id) }));
}

export function useAgentChoices(chat: Chat): AgentChoice[] {
  const servers = useServersQuery().data ?? NONE;
  const hosts = boxesOf(servers).map((box) => box.host);
  const statuses = useServerStatuses(hosts);
  return agentChoices(chat, servers, (host) => statuses[hosts.indexOf(host)]?.data);
}
