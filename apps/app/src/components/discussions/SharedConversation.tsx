import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { SharedChat } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { ChatFeed } from './ChatFeed.js';
import { ChatFileContext } from './ChatFiles.js';
import { useFileSource } from './chat-file-read.js';
import { ChatGallery } from './ImageViewer.js';
import type { AgentFace } from './ChatMessages.js';
import { feedRows, shownLength, useWorkerStates } from './ChatPage.js';
import { ApprovalAnswererContext, WorkerStatesContext } from './ChatParts.js';
import { BELOW_BAR, FILL, GUTTER } from './ChatTop.js';
import { Composer } from './Composer.js';
import { ReportReplies } from './ReportReply.js';
import { ChatBoxContext } from './ServerApproval.js';
import { side } from '../ui/edges.js';
import { GUEST_ANSWERS } from '../../lib/chat-askers.js';
import { useConversation, type Conversation } from '../../lib/chat-conversation.js';
import { draftOf, keepDraft } from '../../lib/chat-drafts.js';
import type { FeedPlace } from '../../lib/chat-place.js';
import { ownTexts } from '../../lib/chat-recall.js';
import { useStickToBottom } from '../../lib/chat-scroll.js';
import { chatView } from '../../lib/chat-scroll-kept.js';
import { NO_SEAT, dockState } from '../../lib/chat-turn.js';
import { useWatching } from '../../lib/chat-watch.js';
import { useReachableGate } from '../../lib/chat-queries.js';
import { guestGate, sharedNote } from '../../lib/shared-chat.js';
import { WEB, webOnly } from '../../lib/style.js';
import { useStable } from '../../lib/use-stable.js';

const refuse = (): Promise<never> => Promise.reject(new Error(GUEST_ANSWERS));
const NO_BOX = { host: null, agent: '', live: false, outside: true, decide: refuse };

const NOTE_BAR = webOnly({ position: 'sticky', bottom: 0, zIndex: 3 });

export function ReadNote({ page }: { page: SharedChat }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column background={palette.bg} border={{ top: side(palette.border) }} padding={{ x: GUTTER, y: 12 }} align="center" style={NOTE_BAR}>
      <Text size="sm" color="secondary">{sharedNote(page.viewer, page.chat.access)}</Text>
    </Column>
  );
}

interface Props {
  page: SharedChat;
  host: string;
  agent: AgentFace;
  top: ReactNode;
  place: FeedPlace;
  reads?: boolean;
}

interface DockProps {
  talk: Conversation;
  page: SharedChat;
  agent: AgentFace;
}

function GuestComposer({ talk, page, agent }: DockProps): ReactNode {
  const me = activeAccount()?.user.id ?? null;
  const { reply, watched, queue, shown, actions } = talk;
  const gate = useReachableGate(guestGate(talk.status));
  const { waiting, stoppable } = dockState(reply.live, watched, queue);
  return (
    <Composer
      placeholder={`Ask ${agent.name}`}
      waiting={waiting}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      docked
      autoFocus={WEB}
      attach={false}
      history={ownTexts(shown.messages, me)}
      draft={{ read: () => draftOf(me, page.chat.id), keep: (text) => { keepDraft(me, page.chat.id, text); } }}
      skillsOf={null}
      mentionsOf={null}
      onSend={(text) => actions.send(text)}
      onStop={stoppable ? reply.stop : undefined}
      stopping={reply.stopping}
      sendWhileAnswering={queue}
    />
  );
}

export function SharedConversation({ page, host, agent, top, place, reads = false }: Props): ReactNode {
  const { chat } = page;
  const watching = useWatching(reads ? host : null, page.watch);
  const talk = useConversation(page, reads ? watching.host : host, reads, NO_SEAT);
  const { reply, watched, shown } = talk;
  const ticket = useStable(() => (reads ? page.watch : page.ticket));
  const files = useFileSource(talk.host, chat.id, ticket, reads, watching.waiting, chat.title);
  const states = useWorkerStates(page, talk);
  useStickToBottom(chatView(chat.id, undefined), `${String(shown.messages.length)}:${String(watched)}:${String(shownLength(reply.live.parts))}:${String(shownLength(talk.post?.parts ?? []))}`, place);
  return (
    <ChatBoxContext.Provider value={NO_BOX}>
      <ChatFileContext.Provider value={files}>
        <WorkerStatesContext.Provider value={states}>
          <ApprovalAnswererContext.Provider value={GUEST_ANSWERS}>
            <ReportReplies chat={chat.id}>
              <ChatGallery talk={talk}>
                <Column weight={1} style={FILL}>
                  {top}
                  <Column weight={1} minWidth={0} style={BELOW_BAR}>
                    <ChatFeed key={chat.id} rows={feedRows(page, talk, agent, { reply: refuse, post: refuse }, true)} place={place} />
                    {reads ? <ReadNote page={page} /> : <GuestComposer talk={talk} page={page} agent={agent} />}
                  </Column>
                </Column>
              </ChatGallery>
            </ReportReplies>
          </ApprovalAnswererContext.Provider>
        </WorkerStatesContext.Provider>
      </ChatFileContext.Provider>
    </ChatBoxContext.Provider>
  );
}
