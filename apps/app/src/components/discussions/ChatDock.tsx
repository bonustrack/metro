import type { ReactNode } from 'react';
import type { SentModel } from '@metro-labs/core/chat';
import type { Chat } from '@metro-labs/client/api/chats';
import type { Server } from '@metro-labs/client/api/servers';
import type { AgentFace } from './ChatMessages.js';
import { draftOf, keepDraft } from '../../lib/chat-drafts.js';
import { ownTexts } from '../../lib/chat-recall.js';
import { activeAccount } from '@metro-labs/client/auth/account';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { useComposerModel } from './composer-model.js';
import { useSentModel } from './ModelPicker.js';
import { fileMaxOf, filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import type { Conversation } from '../../lib/chat-conversation.js';
import { chatGate, skillsSourceOf, type ChatGate } from '../../lib/chat-queries.js';
import { useChatEffort } from '../../lib/chat-effort.js';
import { dockState } from '../../lib/chat-turn.js';
import type { MentionChoice } from '../../lib/mention-menu.js';
import { useSiblingChats } from '../../lib/chat-link-choices.js';
import { WEB } from '../../lib/style.js';
import { useIsTouch } from '../../lib/media.js';

export const READ_ONLY: ChatGate = { kind: 'closed', why: 'You can read this chat. Only people with write access send messages.' };

interface DockProps {
  chat: string;
  project: string | null;
  agentId: string;
  agent: AgentFace;
  talk: Conversation;
  gate: ChatGate;
  people: readonly MentionChoice[];
  above: ReactNode;
  onSend: (text: string, files: PickedFile[], model: SentModel | null) => Promise<void>;
}

const modelSourceOf = (agent: string, talk: Conversation): { agent: string; host: string | null } => ({ agent, host: talk.reads ? null : talk.host });

export function ChatDock({ chat, project, agentId, agent, talk, gate, people, above, onSend }: DockProps): ReactNode {
  const me = activeAccount()?.user.id ?? null;
  const { reply, watched, queue, status } = talk;
  const { waiting, stoppable } = dockState(reply.live, watched, queue, talk.reads);
  const [effort, pickEffort] = useChatEffort(chat);
  const source = modelSourceOf(agentId, talk);
  const model = useComposerModel(chat, source, talk.shown.messages, status);
  const touch = useIsTouch();
  const chats = useSiblingChats(agentId, project, chat);
  const sentWith = useSentModel(source, model.pick);
  return (
    <Composer
      placeholder={`Ask ${agent.name}`}
      waiting={waiting}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      blockedElsewhere={gate !== READ_ONLY && !touch}
      docked
      above={above}
      autoFocus={WEB}
      attach={gate !== READ_ONLY && filesAllowed(status)}
      fileMax={fileMaxOf(status)}
      history={ownTexts(talk.shown.messages, me)}
      draft={{ read: () => draftOf(me, chat), keep: (text) => { keepDraft(me, chat, text); } }}
      skillsOf={gate === READ_ONLY ? null : skillsSourceOf(agentId, gate)}
      mentionsOf={people}
      chatsOf={gate === READ_ONLY ? undefined : chats}
      onSend={(text, files) => onSend(text, files, sentWith)}
      onStop={stoppable ? reply.stop : undefined}
      stopping={reply.stopping}
      sendWhileAnswering={queue}
      footer={gate === READ_ONLY ? undefined : <ChatControls agent={agentId} host={talk.host} status={status} effort={effort} onEffort={pickEffort} model={model.pick} pending={model.pending} from={model.from} onModel={model.onModel} />}
    />
  );
}

export const gateOf = (chat: Chat, server: Server | undefined, status: Conversation['status']): ChatGate => (chat.access === 'read' ? READ_ONLY : chatGate(server, status));

export const closedWhy = (gate: ChatGate): string | null => (gate.kind === 'closed' && gate !== READ_ONLY ? gate.why : null);
