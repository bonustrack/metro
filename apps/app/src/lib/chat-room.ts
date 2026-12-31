import { createContext, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Chat } from '@metro-labs/client/api/chats';
import { agentSeed, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { PickedFile } from './chat-files.js';
import { sendToChannel, type HostOf } from './chat-channel-send.js';
import { outgoingMessage, sendOutgoing } from './chat-outbox.js';
import { useStable } from './use-stable.js';

export interface Face {
  name: string;
  seed: string;
  avatar: string | null;
}

export interface Replying {
  message: string;
  agent: string;
}

export type DecideAs = (agent: string, approval: string, allow: boolean, quote?: string) => Promise<string>;

export interface AgentRoom {
  chat: Chat;
  serverOf: (agent: string) => Server | undefined;
  decide: DecideAs;
  reply: (to: Replying) => void;
}

export const AgentRoomContext = createContext<AgentRoom | null>(null);

export const boxOf = (server: Server | undefined): string | null => (server?.kind === 'box' ? server.host : null);

export const faceOf = (server: Server | undefined, fallback: string): Face => ({
  name: server === undefined ? 'Agent' : serverLabel(server),
  seed: server === undefined ? fallback : agentSeed(server),
  avatar: server?.avatar ?? null,
});

export interface Directory {
  serverOf: (agent: string) => Server | undefined;
  hostOf: HostOf;
  face: (agent: string) => Face;
}

export function directoryOf(servers: readonly Server[]): Directory {
  const byId = new Map(servers.map((server) => [server.id, server]));
  const faces = new Map<string, Face>();
  const serverOf = (agent: string): Server | undefined => byId.get(agent);
  const face = (agent: string): Face => {
    const known = faces.get(agent) ?? faceOf(serverOf(agent), agent);
    faces.set(agent, known);
    return known;
  };
  return { serverOf, hostOf: (agent) => boxOf(serverOf(agent)), face };
}

export interface ChannelSender {
  send: (text: string, files?: readonly PickedFile[]) => Promise<void>;
  say: (agent: string, text: string) => Promise<void>;
  replying: Replying | null;
  reply: (to: Replying | null) => void;
}

export function useChannelSender(chat: Pick<Chat, 'id' | 'agent'>, { hostOf, face }: Directory): ChannelSender {
  const client = useQueryClient();
  const [replying, reply] = useState<Replying | null>(null);
  const post = async (text: string, files: readonly PickedFile[], repliesTo: string | null): Promise<void> => {
    const shown = outgoingMessage(activeAccount()?.user.id ?? null, text, files, Date.now());
    await sendOutgoing(chat.id, shown, files, () => sendToChannel(client, chat, { text, files, repliesTo }, hostOf));
  };
  const send = useStable(async (text: string, files: readonly PickedFile[] = []) => {
    const to = replying;
    reply(null);
    await post(text, files, to?.message ?? null).catch((err: unknown) => {
      reply(to);
      throw err;
    });
  });
  const say = useStable((agent: string, text: string) => post(`@${face(agent).name} ${text}`, [], null));
  return useMemo(() => ({ send, say, replying, reply }), [send, say, replying]);
}
