import { type ReactNode, useMemo } from 'react';
import type { ChatPage as Page } from '@metro-labs/client/api/chats';
import { ApprovalAnswererContext, WorkerStatesContext } from './ChatParts.js';
import { ChatBoxContext } from './ServerApproval.js';
import { ChatFileContext } from './ChatFiles.js';
import { useFileSource } from './chat-file-read.js';
import { ChatGallery } from './ImageViewer.js';
import { AgentClosedContext } from './AgentClosed.js';
import { MarkUnread } from './ChatMenu.js';
import { ReportReplies } from './ReportReply.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { postAnswerer } from '../../lib/chat-askers.js';
import { useSkillLinks } from '../../lib/chat-queries.js';
import { AgentRoomContext, type AgentRoom } from '../../lib/chat-room.js';
import { useStable } from '../../lib/use-stable.js';
import type { MentionChoice } from '../../lib/mention-menu.js';
import { MentionPeopleContext } from '../../lib/mention-people.js';
import { holdsSkillStep, SkillLinksContext } from '../../lib/skill-links.js';
import { useWorkerStates } from './FeedRows.js';

interface ContextsProps {
  page: Page;
  talk: Conversation;
  mentions: readonly MentionChoice[];
  closed: string | null;
  waiting: boolean;
  room: AgentRoom | null;
  children: ReactNode;
}

export function ChatContexts({ page, talk, mentions, closed, waiting, room, children }: ContextsProps): ReactNode {
  const { host, reads } = talk;
  const { id, agent } = page.chat;
  const decide = useStable(talk.actions.decide);
  const ticket = useStable(() => (reads ? page.watch : page.ticket));
  const live = talk.status === undefined ? undefined : talk.status.state === 'live';
  const box = useMemo(() => ({ host: reads ? null : host, agent, live, decide }), [reads, host, agent, live, decide]);
  const files = useFileSource(host, id, ticket, reads, waiting, page.chat.title);
  const states = useWorkerStates(page, talk);
  const skills = useSkillLinks(agent, talk.shown.messages, holdsSkillStep(talk.reply.live.parts) || holdsSkillStep(talk.post?.parts ?? []));
  return (
    <ChatBoxContext.Provider value={box}>
      <ChatFileContext.Provider value={files}>
        <WorkerStatesContext.Provider value={states}>
          <MentionPeopleContext.Provider value={mentions}>
            <SkillLinksContext.Provider value={skills}>
              <ApprovalAnswererContext.Provider value={postAnswerer(talk)}>
                <AgentClosedContext.Provider value={closed}><MarkUnread chat={page.chat}><ReportReplies chat={id}><ChatGallery talk={talk}><AgentRoomContext.Provider value={room}>{children}</AgentRoomContext.Provider></ChatGallery></ReportReplies></MarkUnread></AgentClosedContext.Provider>
              </ApprovalAnswererContext.Provider>
            </SkillLinksContext.Provider>
          </MentionPeopleContext.Provider>
        </WorkerStatesContext.Provider>
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}
