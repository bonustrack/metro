import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { NO_CHAT_LIST_VIEW } from '@metro-labs/core/chat-tags';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { startEphemeralChat } from '@metro-labs/client/api/chat-ephemeral';
import { startChat } from '@metro-labs/client/api/chats';
import { agentSeed, boxesOf, serverLabel, type BoxServer, type ServerStatus } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { underTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { ErrorState } from '../ui/ErrorState.js';
import { AVATAR_SIZE, CHAT_WIDTH, ICON_SIZE, PAGE_PAD, PANE_GUTTER } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import { CenteredSpinner } from './ChatTop.js';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { useSentModel } from './ModelPicker.js';
import { PresetChip } from './NewChatPreset.js';
import { NewChatProject } from './NewChatProject.js';
import { AgentTabs } from './NewChatTabs.js';
import { PrivateChatView } from './PrivateChatView.js';
import type { ModelSource } from './ModelName.js';
import { useBoardShown } from '../../lib/board-shown.js';
import { keepModel, modelFor, type ModelChoice } from '../../lib/chat-choice.js';
import { effortFor, keepEffort, type EffortChoice } from '../../lib/chat-effort.js';
import { fileInputsOf } from '../../lib/chat-file-inputs.js';
import { fileMaxOf, filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { handSent } from '../../lib/chat-handover.js';
import { useSiblingChats } from '../../lib/chat-link-choices.js';
import { changeChatTags, changeChatView, chatGate, holdSent, putChat, skillsSourceOf, useBoxStatus, useChatsQuery, useChatViewQuery, useReachableGate, useTagOptionsQuery } from '../../lib/chat-queries.js';
import { logError } from '../../lib/log.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';
import { go, goInstead } from '../../lib/nav.js';
import { agentUsage, arrangeAgents, inOrder, keepAgent, lastAgent } from '../../lib/new-chat-agents.js';
import { setNewChatPreset, startTags, useNewChatPreset, type NewChatPreset } from '../../lib/new-chat-preset.js';
import { keepProject, lastProject, startProject } from '../../lib/new-chat-project.js';
import { privateAllowed, type PrivateChatSession } from '../../lib/private-chat.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { hideRailTip } from '../../lib/rail-tip-store.js';
import { hoverColor } from '../../lib/theme.js';
import { useDocumentTitle } from '../../lib/title.js';
import { SHRINK, WEB } from '../../lib/style.js';

const HOME_ROWS = 2;
const EDGE = 40;

const CHIP_PAD = 6;
const CHIP_HEIGHT = AVATAR_SIZE.row + 2 * CHIP_PAD;
const NAME_MAX = 180;
const PRIVATE_TIP = 'Not saved, clears when you leave';

const chipStyles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, height: CHIP_HEIGHT, paddingLeft: CHIP_PAD, paddingRight: 12, borderRadius: 10, maxWidth: '100%' },
  name: { flexShrink: 1, minWidth: 0, maxWidth: NAME_MAX },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: 1, flexShrink: 0 },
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

const askWords = (server: BoxServer | undefined, ephemeral: boolean): string =>
  server === undefined ? 'Choose an agent above' : ephemeral ? `Ask ${serverLabel(server)} privately` : `Ask ${serverLabel(server)}`;

interface StartBoxProps {
  server: BoxServer | undefined;
  status: ServerStatus | undefined;
  ephemeral: boolean;
  project: string | null;
  footer: ReactNode;
  onSend: (text: string, files: PickedFile[]) => Promise<void>;
}

function StartBox({ server, status, ephemeral, project, footer, onSend }: StartBoxProps): ReactNode {
  const gate = useReachableGate(chatGate(server, status));
  const touch = useIsTouch();
  const chats = useSiblingChats(server?.id ?? null, ephemeral ? null : project);
  return (
    <Composer
      placeholder={askWords(server, ephemeral)}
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
      chatsOf={chats}
      footer={footer}
      onSend={onSend}
    />
  );
}

function PrivateToggle({ active, onToggle }: { active: boolean; onToggle: () => void }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const style = StyleSheet.flatten([
    chipStyles.toggle,
    {
      backgroundColor: active ? palette.inputBg : hovered ? hoverColor(palette) : 'transparent',
      borderColor: active ? palette.text : palette.border,
    },
  ]);
  const color = active || hovered ? palette.text : palette.sub;
  const shown = underTip(PRIVATE_TIP);
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    shown.onHoverIn(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    hideRailTip();
  };
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel="Private chat"
      accessibilityHint={PRIVATE_TIP}
      accessibilityState={{ checked: active }}
      onPress={onToggle}
      onPressIn={hideRailTip}
      onHoverIn={enter}
      onHoverOut={leave}
      style={style}
    >
      <Icon name="ghost" size={ICON_SIZE.sm} color={color} />
      <Text size="sm" color={active || hovered ? 'primary' : 'secondary'} fontWeight={active ? 'semibold' : undefined}>
        Private
      </Text>
    </Pressable>
  );
}

const sourceOf = (server: BoxServer | undefined): ModelSource => ({ agent: server?.id ?? '', host: server?.host ?? null });

function useAgentOrder(boxes: BoxServer[], saved: boolean): [string[], (order: string[]) => void] {
  const shown = boxes.map((b) => b.id);
  const [kept, keep] = useState({ order: shown, saved });
  if (saved && !kept.saved) keep({ order: shown, saved });
  return [kept.order, (order) => { keep({ order, saved }); }];
}

interface StartProps {
  boxes: BoxServer[];
  saved: boolean;
  initial: string | undefined;
  onPrivate: (session: PrivateChatSession) => void;
}

interface StartOptionsProps {
  narrow: boolean;
  ephemeral: boolean;
  canHide: boolean;
  project: string | null;
  preset: NewChatPreset | null;
  onProject: (project: string | null) => void;
  onPrivate: () => void;
}

function StartOptions({ narrow, ephemeral, canHide, project, preset, onProject, onPrivate }: StartOptionsProps): ReactNode {
  return (
    <Row align="center" justify={ephemeral ? 'end' : 'spaceBetween'} gap={8} padding={{ x: narrow ? PANE_GUTTER : 0 }}>
      {ephemeral ? null : (
        <Row align="center" gap={8} minWidth={0} style={SHRINK}>
          <NewChatProject value={project} onChange={onProject} />
          {preset === null || preset.kind === 'project' ? null : <PresetChip preset={preset} />}
        </Row>
      )}
      {canHide ? <PrivateToggle active={ephemeral} onToggle={onPrivate} /> : null}
    </Row>
  );
}

function useStartProject(): { preset: NewChatPreset | null; project: string | null; chooseProject: (next: string | null) => void } {
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [kept] = useState(lastProject);
  const known = useTagOptionsQuery().data?.projects;
  const preset = useNewChatPreset();
  const own = chosen === undefined ? startProject(kept, known) : chosen;
  const chooseProject = (next: string | null): void => {
    if (preset?.kind === 'project') setNewChatPreset(null);
    setChosen(next);
    keepProject(next);
  };
  return { preset, project: preset?.kind === 'project' ? preset.name : own, chooseProject };
}

function Start({ boxes, saved, initial, onPrivate }: StartProps): ReactNode {
  const client = useQueryClient();
  const narrow = useIsNarrow();
  const [picked, setPicked] = useState<string | null>(() => firstAgent(boxes, initial));
  const [effort, setEffort] = useState<EffortChoice>(null);
  const [model, setModel] = useState<ModelChoice>(null);
  const { preset, project, chooseProject } = useStartProject();
  const [wantsPrivate, setWantsPrivate] = useState(false);
  const [order, setOrder] = useAgentOrder(boxes, saved);
  const view = useChatViewQuery().data ?? NO_CHAT_LIST_VIEW;
  const server = boxes.find((b) => b.id === picked);
  const source = sourceOf(server);
  const status = useBoxStatus(source.host);
  const sentWith = useSentModel(source, modelFor(status, model));
  const canHide = privateAllowed(status);
  const ephemeral = wantsPrivate && canHide;
  const send = async (text: string, files: PickedFile[]): Promise<void> => {
    if (server === undefined) throw new Error('Choose an agent first.');
    if (ephemeral) {
      const opened = await startEphemeralChat(server.id);
      onPrivate({
        ...opened,
        server,
        first: { text, files, model: sentWith, effort: effortFor(status, effort), pick: modelFor(status, model) },
      });
      return;
    }
    const started = await startChat({ agent: server.id, text, files: await fileInputsOf(files), model: sentWith, project });
    keepAgent(server.id);
    keepEffort(started.chat.id, effortFor(status, effort));
    keepModel(started.chat.id, modelFor(status, model));
    holdSent(started.message, started.ticket, text, files);
    handSent(server.host, started.chat.id, started.message.id);
    await putChat(client, started.chat);
    const tags = startTags(started.chat.tags, project, preset);
    if (tags !== null) changeChatTags(client, started.chat, tags).catch(logError('new chat tags'));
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
  const options = <StartOptions narrow={narrow} ephemeral={ephemeral} canHide={canHide} project={project} preset={preset} onProject={chooseProject} onPrivate={() => { setWantsPrivate((now) => !now); }} />;
  return (
    <Column gap={12}>
      {narrow ? options : null}
      <Column>
        <AgentTabs boxes={inOrder(boxes, order)} picked={server?.id ?? null} onPick={pick} onOrder={reorder} />
        <StartBox
          server={server}
          status={status}
          ephemeral={ephemeral}
          project={project}
          footer={<ChatControls agent={picked} host={source.host} status={status} effort={effort} onEffort={setEffort} model={model} onModel={setModel} scope="new" />}
          onSend={send}
        />
      </Column>
      {narrow ? null : options}
    </Column>
  );
}

function Placed({ children }: { children: ReactNode }): ReactNode {
  const narrow = useIsNarrow();
  const padding = narrow ? { top: EDGE } : { x: PAGE_PAD, y: EDGE };
  return (
    <Column weight={1} align="center" justify={narrow ? 'end' : 'center'} padding={padding}>
      <Column width="100%" maxWidth={narrow ? undefined : CHAT_WIDTH}>
        {children}
      </Column>
    </Column>
  );
}

function useHomeAddress(moved: boolean): void {
  const narrow = useIsNarrow();
  const board = useBoardShown();
  const home = moved && !narrow && !board;
  useEffect(() => {
    if (home) goInstead({ kind: 'chat-home' });
  }, [home]);
}

function Arranged({ boxes, initial, onPrivate }: { boxes: BoxServer[]; initial: string | undefined; onPrivate: (session: PrivateChatSession) => void }): ReactNode {
  const view = useChatViewQuery();
  const chats = useChatsQuery();
  if (!view.isFetched || !chats.isFetched) return <CenteredSpinner />;
  const me = activeAccount()?.user.id ?? null;
  return (
    <Placed>
      <Start boxes={arrangeAgents(boxes, view.data?.agents ?? [], agentUsage(chats.data ?? [], me))} saved={view.data !== undefined} initial={initial} onPrivate={onPrivate} />
    </Placed>
  );
}

export function NewChat({ agent, moved = false }: { agent?: string; moved?: boolean }): ReactNode {
  const [privateSession, setPrivateSession] = useState<PrivateChatSession | null>(null);
  const { data, error, refetch } = useServersQuery();
  useHomeAddress(moved);
  useDocumentTitle(privateSession === null ? 'Chats' : 'Private chat');
  if (privateSession !== null) {
    return <PrivateChatView key={privateSession.chat} session={privateSession} onClose={() => { setPrivateSession(null); }} />;
  }
  if (error !== null && data === undefined) return <ErrorState title="Could not read the agents" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} />;
  const boxes = data === undefined ? null : boxesOf(data);
  if (boxes?.length === 0)
    return <StateBlock icon="chat" title="No agent can chat yet" text="Chats run on an agent's server. Launch an agent with a server first." action={{ label: 'Open the agents', onPress: () => { go({ kind: 'servers' }); } }} />;
  if (boxes === null) return <CenteredSpinner />;
  return <Arranged boxes={boxes} initial={agent} onPrivate={setPrivateSession} />;
}
