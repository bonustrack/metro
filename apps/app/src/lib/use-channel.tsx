import { memo, type ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChatPage } from '@metro-labs/client/api/chats';
import { busyAgents, isChannel, joinTalks, pageFor, speaks, type StoredTalk } from './chat-channel-view.js';
import { decideOn, useConversation, type Conversation } from './chat-conversation.js';
import { outboxView, settleOutgoing, useOutgoing } from './chat-outbox.js';
import { useChannelSender, type AgentRoom, type ChannelSender, type Directory } from './chat-room.js';
import { NO_SEAT } from './chat-turn.js';
import { useWatching } from './chat-watch.js';
import { useAgentTickets } from './use-agent-tickets.js';
import { useStable } from './use-stable.js';

const TALKS_MAX = 12;

type OnTalk = (agent: string, talk: StoredTalk | null) => void;

interface TalkProps {
  page: ChatPage;
  agent: string;
  host: string | null;
  say: ChannelSender['say'];
  onTalk: OnTalk;
}

function Followed({ page, agent, host, say, onTalk }: TalkProps): null {
  const reads = page.chat.access === 'read';
  const watching = useWatching(reads ? host : null, page.watch);
  const seat = useMemo(() => ({ agent, say: (text: string) => say(agent, text) }), [agent, say]);
  const talk = useConversation(page, reads ? watching.host : host, reads, seat);
  useEffect(() => { onTalk(agent, { agent, talk, ticket: page.ticket }); });
  useEffect(() => () => { onTalk(agent, null); }, [agent, onTalk]);
  return null;
}

const FollowedAgent = memo(function FollowedAgent({ page, ...props }: TalkProps): ReactElement | null {
  const tickets = useAgentTickets(page.chat.id, props.agent);
  const own = useMemo(() => (tickets === undefined ? null : { ...pageFor(page, props.agent), ...tickets }), [page, props.agent, tickets]);
  return own === null ? null : <Followed page={own} {...props} />;
});

const NO_TALKS: ReadonlyMap<string, StoredTalk> = new Map();

function useOthers(): [ReadonlyMap<string, StoredTalk>, OnTalk] {
  const [others, setOthers] = useState(NO_TALKS);
  const onTalk = useCallback<OnTalk>((agent, talk) => {
    setOthers((now) => {
      const next = new Map(now);
      if (talk === null) next.delete(agent);
      else next.set(agent, talk);
      return next;
    });
  }, []);
  return [others, onTalk];
}

export interface Channel {
  talk: Conversation;
  talks: StoredTalk[];
  waiting: boolean;
  sender: ChannelSender;
  room: AgentRoom | null;
  followed: ReactElement[];
}

export function useChannel(page: ChatPage, directory: Directory): Channel {
  const { chat } = page;
  const several = isChannel(chat);
  const reads = chat.access === 'read';
  const client = useQueryClient();
  const sender = useChannelSender(chat.id, directory);
  const { say, send, reply } = sender;
  const seat = useMemo(() => (several ? { agent: chat.agent, say: (text: string) => say(chat.agent, text) } : NO_SEAT), [several, chat.agent, say]);
  const host = directory.hostOf(chat.agent);
  const watching = useWatching(reads ? host : null, page.watch);
  const base = useConversation(useMemo(() => pageFor(page, chat.agent), [page, chat.agent]), reads ? watching.host : host, reads, seat);
  const [others, onTalk] = useOthers();
  const outgoing = useOutgoing(chat.id);
  const busy = useMemo(() => new Set(several ? busyAgents(page) : []), [several, page]);
  const talks = useMemo(() => {
    if (!several) return [];
    const own = { agent: chat.agent, talk: base, ticket: page.ticket };
    const talkOf = (agent: string): StoredTalk | undefined => (agent === chat.agent ? own : others.get(agent));
    return chat.agents.filter((agent) => busy.has(agent) || (agent === chat.agent && speaks(base))).flatMap((agent) => talkOf(agent) ?? []);
  }, [several, chat, base, page.ticket, busy, others]);
  useEffect(() => {
    if (several) settleOutgoing(chat.id, page.messages);
  }, [several, chat.id, page.messages]);
  const decide = useStable<Parameters<AgentRoom['decide']>, Promise<string>>((agent, approval, allow, quote) => {
    const talk = talks.find((one) => one.agent === agent)?.talk;
    return talk === undefined ? decideOn(client, directory.hostOf(agent), { approval, allow, quote }, (goOn) => say(agent, goOn)) : talk.actions.decide(approval, allow, quote);
  });
  const room = useMemo(() => (several ? { chat, serverOf: directory.serverOf, decide, reply } : null), [several, chat, directory, decide, reply]);
  const talk = useMemo(() => (several ? joinTalks(base, talks, outboxView(page.messages, outgoing), send) : base), [several, base, talks, page.messages, outgoing, send]);
  const followed = [...busy].filter((agent) => agent !== chat.agent).slice(0, TALKS_MAX).map((agent) => <FollowedAgent key={agent} page={page} agent={agent} host={directory.hostOf(agent)} say={say} onTalk={onTalk} />);
  return { talk, talks, waiting: watching.waiting, sender, room, followed };
}
