import { type ReactNode, useContext, useMemo } from 'react';
import { viewTicket, watchTicket } from '@metro-labs/client/api/chats';
import { closedWhy, gateOf } from '../../lib/chat-gate.js';
import { useBoxStatus } from '../../lib/chat-queries.js';
import { AgentRoomContext, boxOf, type AgentRoom } from '../../lib/chat-room.js';
import type { StoredTalk } from '../../lib/chat-channel-view.js';
import { useStable } from '../../lib/use-stable.js';
import { AgentClosedContext } from './AgentClosed.js';
import { ChatFileContext } from './ChatFiles.js';
import { ReplyToContext } from './MessageMenu.js';
import { ChatBoxContext } from './ServerApproval.js';

interface BoxProps {
  agent: string;
  children: ReactNode;
}

function Boxed({ room, agent, children }: BoxProps & { room: AgentRoom }): ReactNode {
  const { chat, serverOf, decide, reply } = room;
  const server = serverOf(agent);
  const host = boxOf(server);
  const status = useBoxStatus(host);
  const reads = chat.access === 'read';
  const live = status === undefined ? undefined : status.state === 'live';
  const box = useMemo(() => ({ host: reads ? null : host, agent, live, decide: (approval: string, allow: boolean, quote?: string) => decide(agent, approval, allow, quote) }), [reads, host, agent, live, decide]);
  const replyTo = useMemo(() => (reads ? null : (message: string) => { reply({ message, agent }); }), [reads, reply, agent]);
  return (
    <ChatBoxContext.Provider value={box}>
      <AgentClosedContext.Provider value={closedWhy(gateOf(chat, server, status))}>
        <ReplyToContext.Provider value={replyTo}>{children}</ReplyToContext.Provider>
      </AgentClosedContext.Provider>
    </ChatBoxContext.Provider>
  );
}

export function AgentBox({ agent, children }: BoxProps): ReactNode {
  const room = useContext(AgentRoomContext);
  return room === null ? children : <Boxed room={room} agent={agent}>{children}</Boxed>;
}

export function TalkBox({ chat, talk: { agent, talk, ticket }, children }: { chat: string; talk: StoredTalk; children: ReactNode }): ReactNode {
  const { host, reads } = talk;
  const now = useStable(() => ticket);
  const files = useMemo(() => ({ host, chat, ticket: now, renew: (id: string) => (reads ? watchTicket : viewTicket)(id, agent) }), [host, chat, now, reads, agent]);
  return (
    <AgentBox agent={agent}>
      <ChatFileContext.Provider value={files}>{children}</ChatFileContext.Provider>
    </AgentBox>
  );
}
