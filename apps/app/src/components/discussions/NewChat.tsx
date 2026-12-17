import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { startChat } from '@metro-labs/client/api/chats';
import { agentSeed, boxesOf, serverLabel, type BoxServer, type ServerStatus } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { Modal, ModalText } from '../Modal.js';
import { Actions } from '../ui/Actions.js';
import { ErrorState } from '../ui/ErrorState.js';
import { AVATAR_SIZE, CHAT_WIDTH, ICON_SIZE, PAGE_PAD, PHONE_PAD } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import { CenteredSpinner } from './ChatTop.js';
import { Composer } from './Composer.js';
import { ChatControls } from './ComposerControls.js';
import { useSentModel } from './ModelPicker.js';
import { NewChatProject } from './NewChatProject.js';
import { controlStyles, type ModelSource } from './ModelName.js';
import { keepModel, modelFor, type ModelChoice } from '../../lib/chat-choice.js';
import { effortFor, keepEffort, type EffortChoice } from '../../lib/chat-effort.js';
import { PeoplePicker, togglePicked } from './PeoplePicker.js';
import { fileInputOf, filesAllowed, type PickedFile } from '../../lib/chat-files.js';
import { changeChatTags, chatGate, holdSent, putChat, skillsSourceOf, useBoxStatus } from '../../lib/chat-queries.js';
import { mayAddAgent } from '../../lib/launch-steps.js';
import { logError } from '../../lib/log.js';
import { useIsNarrow, useIsStacked } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { keepProject, lastProject } from '../../lib/new-chat-project.js';
import { queryError, useOrganizationQuery, useServersQuery } from '../../lib/queries.js';
import { hoverColor } from '../../lib/theme.js';
import { useDocumentTitle } from '../../lib/title.js';
import { WEB } from '../../lib/style.js';

const LAST_AGENT = 'metro.chat.agent';
const HOME_ROWS = 2;
const LIFT = 160;

const CHIP_PAD = 6;
const CHIP_HEIGHT = AVATAR_SIZE.row + 2 * CHIP_PAD;
const NAME_MAX = 180;

const chipStyles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, height: CHIP_HEIGHT, paddingLeft: CHIP_PAD, paddingRight: 12, borderRadius: 10, maxWidth: '100%' },
  add: { width: CHIP_HEIGHT, height: CHIP_HEIGHT, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  name: { flexShrink: 1, minWidth: 0, maxWidth: NAME_MAX },
});

function AgentChoice({ box, picked, onPick }: { box: BoxServer; picked: boolean; onPick: (id: string) => void }): ReactNode {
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

function AddAgent(): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const tip = topTip('New agent');
  const frame = StyleSheet.flatten([chipStyles.add, hovered ? { backgroundColor: hoverColor(palette) } : null]);
  const enter = (event: { currentTarget: unknown }): void => {
    hover.onHoverIn();
    tip.onHoverIn(event);
  };
  const leave = (): void => {
    hover.onHoverOut();
    hideRailTip();
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="New agent" onPress={() => { hideRailTip(); go({ kind: 'launch' }); }} onHoverIn={enter} onHoverOut={leave} style={frame}>
      <Icon name="plus" size={ICON_SIZE.md} color={hovered ? palette.link : palette.sub} />
    </Pressable>
  );
}

function AgentRow({ boxes, picked, onPick }: { boxes: BoxServer[]; picked: string | null; onPick: (id: string) => void }): ReactNode {
  return (
    <Row align="center" wrap gap={4}>
      {boxes.map((box) => <AgentChoice key={box.id} box={box} picked={box.id === picked} onPick={onPick} />)}
      {mayAddAgent(activeAccount()?.role) ? <AddAgent /> : null}
    </Row>
  );
}

function peopleWords(people: readonly { name?: string | null; email?: string | null }[]): string {
  const first = people[0];
  if (first === undefined) return 'Add people';
  return `${first.name ?? first.email ?? 'A member'}${people.length > 1 ? ` +${String(people.length - 1)}` : ''}`;
}

function PeopleButton({ invited, onPress }: { invited: ReadonlySet<string>; onPress: () => void }): ReactNode {
  const palette = useKitPalette();
  const stacked = useIsStacked();
  const [hovered, hover] = useHover();
  const frame = StyleSheet.flatten([controlStyles.control, hovered ? { backgroundColor: hoverColor(palette) } : null]);
  const members = useOrganizationQuery().data?.members ?? [];
  const people = members.filter((m) => invited.has(m.userId));
  const first = people[0];
  const words = peopleWords(people);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Add people" onPress={onPress} style={frame} {...hover}>
      {first === undefined ? <Icon name="userAdd" size={ICON_SIZE.sm} color={palette.sub} /> : <AgentAvatar seed={first.userId} src={first.picture} size={AVATAR_SIZE.row} />}
      {stacked && first === undefined ? null : <Text size="xs" color="secondary" numberOfLines={1}>{words}</Text>}
    </Pressable>
  );
}

const firstAgent = (boxes: BoxServer[], initial: string | undefined): string | null =>
  [initial, readItem(LAST_AGENT)].find((id) => boxes.some((b) => b.id === id)) ?? boxes[0]?.id ?? null;

const askWords = (server: BoxServer | undefined): string => (server === undefined ? 'Choose an agent above' : `Ask ${serverLabel(server)}`);

interface StartBoxProps {
  server: BoxServer | undefined;
  status: ServerStatus | undefined;
  aside: ReactNode;
  footer: ReactNode;
  onSend: (text: string, files: PickedFile[]) => Promise<void>;
}

function StartBox({ server, status, aside, footer, onSend }: StartBoxProps): ReactNode {
  const gate = chatGate(server, status);
  return (
    <Composer
      placeholder={askWords(server)}
      waiting={false}
      locked={gate.kind === 'wait'}
      blocked={gate.kind === 'closed' ? gate.why : null}
      rows={HOME_ROWS}
      attach={filesAllowed(status)}
      autoFocus={WEB}
      keepUntilSent
      skillsOf={server === undefined ? null : skillsSourceOf(server.id, gate)}
      aside={aside}
      footer={footer}
      onSend={onSend}
    />
  );
}

const sourceOf = (server: BoxServer | undefined): ModelSource => ({ agent: server?.id ?? '', host: server?.host ?? null });

function Start({ boxes, initial }: { boxes: BoxServer[]; initial: string | undefined }): ReactNode {
  const client = useQueryClient();
  const me = activeAccount()?.user;
  const [picked, setPicked] = useState<string | null>(() => firstAgent(boxes, initial));
  const [invited, setInvited] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [effort, setEffort] = useState<EffortChoice>(null);
  const [model, setModel] = useState<ModelChoice>(null);
  const [project, setProject] = useState<string | null>(lastProject);
  const server = boxes.find((b) => b.id === picked);
  const source = sourceOf(server);
  const status = useBoxStatus(source.host);
  const sentWith = useSentModel(source, modelFor(status, model));
  const toggle = (id: string): void => { setInvited((now) => togglePicked(now, id)); };
  const send = async (text: string, files: PickedFile[]): Promise<void> => {
    if (server === undefined) throw new Error('Choose an agent first.');
    const started = await startChat({ agent: server.id, text, members: [...invited], files: files.map(fileInputOf), model: sentWith, project });
    writeItem(LAST_AGENT, server.id);
    keepEffort(started.chat.id, effortFor(status, effort));
    keepModel(started.chat.id, modelFor(status, model));
    holdSent(started.message, started.ticket, text, files);
    await putChat(client, started.chat);
    if (project !== null && started.chat.tags.project === null) changeChatTags(client, started.chat, { project }).catch(logError('new chat project'));
    go({ kind: 'chat', id: started.chat.id });
  };
  return (
    <Column gap={28}>
      <Column gap={12}>
        <AgentRow boxes={boxes} picked={server?.id ?? null} onPick={setPicked} />
        <StartBox
          server={server}
          status={status}
          aside={<PeopleButton invited={invited} onPress={() => { setAdding(true); }} />}
          footer={<ChatControls agent={picked} host={source.host} status={status} effort={effort} onEffort={setEffort} model={model} onModel={setModel} scope="new" />}
          onSend={send}
        />
        <NewChatProject value={project} onChange={(next) => { setProject(next); keepProject(next); }} />
      </Column>
      <Modal title="Add people" open={adding} onClose={() => { setAdding(false); }}>
        <Column gap={16}>
          <ModalText>They can read this chat and write in it.</ModalText>
          <PeoplePicker owner={me?.id ?? ''} picked={invited} toggle={toggle} />
          <Actions error={null} main={{ label: 'Done', onPress: () => { setAdding(false); } }} />
        </Column>
      </Modal>
    </Column>
  );
}

function Centered({ children }: { children: ReactNode }): ReactNode {
  const pad = useIsNarrow() ? PHONE_PAD : PAGE_PAD;
  return (
    <Column weight={1} align="center" justify="center" padding={{ x: pad, top: 40, bottom: LIFT }}>
      <Column width="100%" maxWidth={CHAT_WIDTH}>
        {children}
      </Column>
    </Column>
  );
}

export function NewChat({ agent }: { agent?: string }): ReactNode {
  const { data, error, refetch } = useServersQuery();
  useDocumentTitle('Chats');
  if (error !== null && data === undefined) return <ErrorState title="Could not read the agents" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} />;
  const boxes = data === undefined ? null : boxesOf(data);
  if (boxes?.length === 0)
    return <StateBlock icon="chat" title="No agent can chat yet" text="Chats run on an agent's server. Launch an agent with a server first." action={{ label: 'Open the agents', onPress: () => { go({ kind: 'servers' }); } }} />;
  if (boxes === null) return <CenteredSpinner />;
  return (
    <Centered>
      <Start boxes={boxes} initial={agent} />
    </Centered>
  );
}
