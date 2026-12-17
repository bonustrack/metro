import { type ReactNode, useMemo } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import type { ChatPart } from '@metro-labs/core/chat';
import type { SharedChat } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { ChatFeed } from './ChatFeed.js';
import { ChatFileContext } from './ChatFiles.js';
import type { AgentFace } from './ChatMessages.js';
import { feedRows, useWorkerStates } from './ChatPage.js';
import { ApprovalAnswererContext, WorkerStatesContext } from './ChatParts.js';
import { BELOW_BAR, FILL } from './ChatTop.js';
import { Composer } from './Composer.js';
import { ChatBoxContext } from './ServerApproval.js';
import { GUEST_ANSWERS } from '../../lib/chat-askers.js';
import { useConversation } from '../../lib/chat-conversation.js';
import { draftOf, keepDraft } from '../../lib/chat-drafts.js';
import type { FeedPlace } from '../../lib/chat-place.js';
import { ownTexts } from '../../lib/chat-recall.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { chatView } from '../../lib/chat-scroll-kept.js';
import { dockState } from '../../lib/chat-turn.js';
import { guestGate } from '../../lib/shared-chat.js';
import { WEB } from '../../lib/style.js';
import { useStable } from '../../lib/use-stable.js';

const refuse = (): Promise<never> => Promise.reject(new Error(GUEST_ANSWERS));
const NO_BOX = { host: null, agent: '', live: false, outside: true, decide: refuse };

const shownLength = (parts: readonly ChatPart[]): number => parts.reduce((n, part) => n + (part.type === 'text' ? part.text.length : 100), 0);

interface Props {
  page: SharedChat;
  host: string;
  agent: AgentFace;
  top: ReactNode;
  place: FeedPlace;
}

export function SharedConversation({ page, host, agent, top, place }: Props): ReactNode {
  const { chat } = page;
  const me = activeAccount()?.user.id ?? null;
  const talk = useConversation(page, host);
  const { reply, watched, queue, shown, actions } = talk;
  const ticket = useStable(() => page.ticket);
  const files = useMemo(() => ({ host, chat: chat.id, ticket }), [host, chat.id, ticket]);
  const states = useWorkerStates(page, talk);
  const gate = guestGate(talk.status);
  const { waiting, stoppable } = dockState(reply.live, watched, queue);
  useStickToBottom(chatView(chat.id, undefined), `${String(shown.messages.length)}:${String(watched)}:${String(shownLength(reply.live.parts))}:${String(shownLength(talk.post?.parts ?? []))}`, place);
  return (
    <ChatBoxContext.Provider value={NO_BOX}>
      <ChatFileContext.Provider value={files}>
        <WorkerStatesContext.Provider value={states}>
          <ApprovalAnswererContext.Provider value={GUEST_ANSWERS}>
            <Column weight={1} style={FILL}>
              {top}
              <Column weight={1} minWidth={0} style={BELOW_BAR}>
                <ChatFeed key={chat.id} rows={feedRows(page, talk, agent, { reply: refuse, post: refuse }, true)} place={place} />
                <Composer
                  placeholder={`Ask ${agent.name}`}
                  waiting={waiting}
                  locked={gate.kind === 'wait'}
                  blocked={gate.kind === 'closed' ? gate.why : null}
                  docked
                  autoFocus={WEB}
                  attach={false}
                  history={ownTexts(shown.messages, me)}
                  draft={{ read: () => draftOf(me, chat.id), keep: (text) => { keepDraft(me, chat.id, text); } }}
                  skillsOf={null}
                  mentionsOf={null}
                  onSend={(text) => actions.send(text)}
                  onStop={stoppable ? reply.stop : undefined}
                  stopping={reply.stopping}
                  sendWhileAnswering={queue}
                />
              </Column>
            </Column>
          </ApprovalAnswererContext.Provider>
        </WorkerStatesContext.Provider>
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}
