import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { NO_CHAT_LIST_VIEW } from '@metro-labs/core/chat-tags';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { startChat } from '@metro-labs/client/api/chats';
import { agentSeed, boxesOf, serverLabel, type BoxServer, type ServerStatus } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { AgentAvatar } from '../AgentAvatar.js';
import { useHover } from '../ui/hover.js';
import { ErrorState } from '../ui/ErrorState.js';
import { AVATAR_SIZE, CHAT_WIDTH, PAGE_PAD, PANE_GUTTER } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import { CenteredSpinner } from './ChatTop.js';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { useSentModel } from './ModelPicker.js';
import { NewChatProject } from './NewChatProject.js';
import { AgentTabs } from './NewChatTabs.js';
import type { ModelSource } from './ModelName.js';
import { keepModel, modelFor, type ModelChoice } from '../../lib/chat-choice.js';
import { effortFor, keepEffort, type EffortChoice } from '../../lib/chat-effort.js';
import { fileInputOf, fileMaxOf, filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { changeChatTags, changeChatView, chatGate, holdSent, putChat, skillsSourceOf, useBoxStatus, useChatsQuery, useChatViewQuery } from '../../lib/chat-queries.js';
import { logError } from '../../lib/log.js';
import { useKeyboardShown } from '../../lib/keyboard-shown.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';
import { go, goInstead } from '../../lib/nav.js';
import { agentUsage, arrangeAgents, inOrder, keepAgent, lastAgent } from '../../lib/new-chat-agents.js';
import { keepProject, lastProject } from '../../lib/new-chat-project.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { hoverColor } from '../../lib/theme.js';
import { useDocumentTitle } from '../../lib/title.js';
import { WEB } from '../../lib/style.js';

const HOME_ROWS = 2;
const EDGE = 40;

const CHIP_PAD = 6;
const CHIP_HEIGHT = AVATAR_SIZE.row + 2 * CHIP_PAD;
const NAME_MAX = 180;

const chipStyles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, height: CHIP_HEIGHT, paddingLeft: CHIP_PAD, paddingRight: 12, borderRadius: 10, maxWidth: '100%' },
  name: { flexShrink: 1, minWidth: 0, maxWidth: NAME_MAX },
});

export function AgentChoice({ box, picked, onPick }: { box: BoxServer; picked: boolean; onPick: (id: string) => void }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const lit = picked || hovered;
  const frame = StyleSheet.flatten([chipStyles.chip, picked ? { backgroundColor: palette.inputBg } : hovered ? { backgroundColor: hoverColor(palette) } : null]);
  const name = serverLabel(box);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: picked }} onPress={() => { onPick(box.id); }} style={frame} {...hover}>
      <AgentAvatar seed={agentSeed(box)} src={box.avatar} size={AVATAR_SIZE.row} />
      <Text size="md" color={lit ? 'link' : 'secondary'} fontWeight={picked ? 'semibold' : undefined} numberOfLines={1} style={chipStyles.name}>{name}</Text>
    </Pressable>
  );
}

const firstAgent = (boxes: BoxServer[], initial: string | undefined): string | null =>
  [initial, lastAgent()].find((id) => boxes.some((b) => b.id === id)) ?? boxes[0]?.id ?? null;

const askWords = (server: BoxServer | undefined): string => (server === undefined ? 'Choose an agent above' : `Ask ${serverLabel(server)}`);

interface StartBoxProps {
  server: BoxServer | undefined;
  status: ServerStatus | undefined;
  footer: ReactNode;
  onSend: (text: string, files: PickedFile[]) => Promise<void>;
}

function StartBox({ server, status, footer, onSend }: StartBoxProps): ReactNode {
  const gate = chatGate(server, status);
  const touch = useIsTouch();
  return (
    <Composer
      placeholder={askWords(server)}
      waiting={false}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      blockedElsewhere={server !== undefined && !touch}
      rows={HOME_ROWS}
      attach={filesAllowed(status)}
      fileMax={fileMaxOf(status)}
      autoFocus={WEB}
      keepUntilSent
      skillsOf={server === undefined ? null : skillsSourceOf(server.id, gate)}
      footer={footer}
      onSend={onSend}
    />
  );
}

const sourceOf = (server: BoxServer | undefined): ModelSource => ({ agent: server?.id ?? '', host: server?.host ?? null });

function Start({ boxes, initial }: { boxes: BoxServer[]; initial: string | undefined }): ReactNode {
  const client = useQueryClient();
  const [picked, setPicked] = useState<string | null>(() => firstAgent(boxes, initial));
  const [effort, setEffort] = useState<EffortChoice>(null);
  const [model, setModel] = useState<ModelChoice>(null);
  const [project, setProject] = useState<string | null>(lastProject);
  const [order, setOrder] = useState<string[]>(() => boxes.map((b) => b.id));
  const view = useChatViewQuery().data ?? NO_CHAT_LIST_VIEW;
  const server = boxes.find((b) => b.id === picked);
  const source = sourceOf(server);
  const status = useBoxStatus(source.host);
  const sentWith = useSentModel(source, modelFor(status, model));
  const send = async (text: string, files: PickedFile[]): Promise<void> => {
    if (server === undefined) throw new Error('Choose an agent first.');
    const started = await startChat({ agent: server.id, text, files: files.map(fileInputOf), model: sentWith, project });
    keepAgent(server.id);
    keepEffort(started.chat.id, effortFor(status, effort));
    keepModel(started.chat.id, modelFor(status, model));
    holdSent(started.message, started.ticket, text, files);
    await putChat(client, started.chat);
    if (project !== null && started.chat.tags.project === null) changeChatTags(client, started.chat, { project }).catch(logError('new chat project'));
    go({ kind: 'chat', id: started.chat.id });
  };
  const pick = (id: string): void => {
    setPicked(id);
    keepAgent(id);
  };
  const reorder = (next: string[]): void => {
    setOrder(next);
    changeChatView(client, { ...view, agents: next }).catch(logError('agent order'));
  };
  return (
    <Column gap={12}>
      <Column>
        <AgentTabs boxes={inOrder(boxes, order)} picked={server?.id ?? null} onPick={pick} onOrder={reorder} />
        <StartBox
          server={server}
          status={status}
          footer={<ChatControls agent={picked} host={source.host} status={status} effort={effort} onEffort={setEffort} model={model} onModel={setModel} scope="new" />}
          onSend={send}
        />
      </Column>
      <NewChatProject value={project} onChange={(next) => { setProject(next); keepProject(next); }} />
    </Column>
  );
}

function Placed({ children }: { children: ReactNode }): ReactNode {
  const narrow = useIsNarrow();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardShown();
  const padding = narrow ? { x: PANE_GUTTER, top: EDGE, bottom: PANE_GUTTER + (keyboard ? 0 : insets.bottom) } : { x: PAGE_PAD, y: EDGE };
  return (
    <Column weight={1} align="center" justify={narrow ? 'end' : 'center'} padding={padding}>
      <Column width="100%" maxWidth={CHAT_WIDTH}>
        {children}
      </Column>
    </Column>
  );
}

function useHomeAddress(moved: boolean): void {
  const narrow = useIsNarrow();
  const home = moved && !narrow;
  useEffect(() => {
    if (home) goInstead({ kind: 'chat-home' });
  }, [home]);
}

function Arranged({ boxes, initial }: { boxes: BoxServer[]; initial: string | undefined }): ReactNode {
  const view = useChatViewQuery();
  const chats = useChatsQuery();
  if (view.isPending || chats.isPending) return <CenteredSpinner />;
  const me = activeAccount()?.user.id ?? null;
  return (
    <Placed>
      <Start boxes={arrangeAgents(boxes, view.data?.agents ?? [], agentUsage(chats.data ?? [], me))} initial={initial} />
    </Placed>
  );
}

export function NewChat({ agent, moved = false }: { agent?: string; moved?: boolean }): ReactNode {
  const { data, error, refetch } = useServersQuery();
  useHomeAddress(moved);
  useDocumentTitle('Chats');
  if (error !== null && data === undefined) return <ErrorState title="Could not read the agents" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} />;
  const boxes = data === undefined ? null : boxesOf(data);
  if (boxes?.length === 0)
    return <StateBlock icon="chat" title="No agent can chat yet" text="Chats run on an agent's server. Launch an agent with a server first." action={{ label: 'Open the agents', onPress: () => { go({ kind: 'servers' }); } }} />;
  if (boxes === null) return <CenteredSpinner />;
  return <Arranged boxes={boxes} initial={agent} />;
}
