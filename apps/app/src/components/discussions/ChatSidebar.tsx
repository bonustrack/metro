import { type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { personName, type Chat, type ChatPerson } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon, type IconName } from '../Icon.js';
import { PaneResizeHandle } from '../shell/PaneResizeHandle.js';
import { useHover } from '../ui/hover.js';
import { side } from '../ui/edges.js';
import { SkeletonLine } from '../ui/RowsSkeleton.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import type { AgentFace } from './ChatMessages.js';
import { ChatEffortPicker, useChatModel } from './ComposerControls.js';
import { WorkerMark } from './WorkerView.js';
import { effortAllowed } from '../../lib/chat-effort.js';
import type { ChatWorker } from '../../lib/chat-workers.js';
import { go } from '../../lib/nav.js';
import { chatSidebarWidth } from '../../lib/pane-width.js';
import { SHRINK, webOnly } from '../../lib/style.js';
import { hoverColor } from '../../lib/theme.js';

const PINNED = webOnly({ position: 'sticky', top: 0, height: '100vh', zIndex: 2 });
const SCROLL = webOnly({ overflowY: 'auto', minHeight: 0 });
const MODEL_PLACEHOLDER = 120;
const MEMBER_ROW = 44;

const styles = StyleSheet.create({
  caps: { textTransform: 'uppercase', letterSpacing: 1 },
  pull: { marginLeft: -10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8, paddingVertical: 6, marginHorizontal: -8, borderRadius: 8 },
});

function Section({ icon, label, count, children }: { icon: IconName; label: string; count?: number; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column gap={10}>
      <Row align="center" gap={8}>
        <Icon name={icon} size={ICON_SIZE.sm} color={palette.sub} />
        <Text size="2xs" color="secondary" style={styles.caps}>{label}</Text>
        {count === undefined ? null : (
          <Column radius={999} padding={{ x: 7, y: 1 }} background={palette.border}>
            <Text size="3xs" color="secondary">{String(count)}</Text>
          </Column>
        )}
      </Row>
      {children}
    </Column>
  );
}

function Member({ seed, picture, name, owner }: { seed: string; picture: string | null; name: string; owner: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={12} height={MEMBER_ROW}>
      <AgentAvatar seed={seed} src={picture} size={AVATAR_SIZE.chat} />
      <Text size="sm" numberOfLines={1} style={SHRINK}>{name}</Text>
      {owner ? <Icon name="crown" size={ICON_SIZE.sm} color={palette.sub} /> : null}
    </Row>
  );
}

function Members({ chat, people, agent }: { chat: Chat; people: ChatPerson[]; agent: AgentFace }): ReactNode {
  const ids = [chat.createdBy, ...chat.members.filter((id) => id !== chat.createdBy)];
  return (
    <Section icon="users" label="Members" count={ids.length + 1}>
      <Column>
        <Member seed={agent.seed} picture={agent.avatar} name={agent.name} owner={false} />
        {ids.map((id) => {
          const person = people.find((p) => p.id === id);
          return <Member key={id} seed={id} picture={person?.picture ?? null} name={personName(person)} owner={id === chat.createdBy} />;
        })}
      </Column>
      {chat.shared === 'organization' ? <Text size="sm" color="secondary">Everyone in the organization can open this chat.</Text> : null}
    </Section>
  );
}

function WorkerRow({ chat, worker, current }: { chat: string; worker: ChatWorker; current: boolean }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  const frame = StyleSheet.flatten([styles.row, current || hovered ? { backgroundColor: hoverColor(palette) } : null]);
  return (
    <Pressable accessibilityRole="link" accessibilityState={{ selected: current }} onPress={() => { go({ kind: 'chat', id: chat, worker: worker.id }); }} style={frame} {...hover}>
      <WorkerMark state={worker.state} />
      <Column weight={1} minWidth={0}>
        <Text size="sm" fontWeight="semibold" numberOfLines={1}>{worker.title}</Text>
        {worker.progress === '' ? null : <Text size="xs" color="secondary" numberOfLines={1}>{worker.progress}</Text>}
      </Column>
    </Pressable>
  );
}

function Workers({ chat, workers, current }: { chat: string; workers: ChatWorker[]; current: string | null }): ReactNode {
  return (
    <Section icon="robot" label="Workers" count={workers.length}>
      {workers.length === 0 ? <Text size="sm" color="secondary">No workers yet.</Text> : workers.map((worker) => <WorkerRow key={worker.id} chat={chat} worker={worker} current={worker.id === current} />)}
    </Section>
  );
}

function Model({ host }: { host: string }): ReactNode {
  const view = useChatModel(host);
  if (view.kind === 'none') return null;
  return (
    <Section icon="processor" label="Model">
      {view.kind === 'pending' ? <SkeletonLine width={MODEL_PLACEHOLDER} /> : <Text size="md" numberOfLines={1}>{view.label}</Text>}
    </Section>
  );
}

export interface SidebarProps {
  chat: Chat;
  people: ChatPerson[];
  agent: AgentFace;
  workers: ChatWorker[];
  current: string | null;
  host: string | null;
  status: ServerStatus | undefined;
}

export function SidebarBody({ chat, people, agent, workers, current, host, status }: SidebarProps): ReactNode {
  const live = host !== null && status?.state === 'live';
  return (
    <Column gap={28} padding={{ x: 18, y: 24 }}>
      <Members chat={chat} people={people} agent={agent} />
      <Workers chat={chat.id} workers={workers} current={current} />
      {live ? <Model host={host} /> : null}
      {effortAllowed(status) ? (
        <Section icon="gauge" label="Effort">
          <Row style={styles.pull}>
            <ChatEffortPicker key={chat.id} chat={chat.id} />
          </Row>
        </Section>
      ) : null}
    </Column>
  );
}

export function ChatSidebar(props: SidebarProps): ReactNode {
  const palette = useKitPalette();
  const width = chatSidebarWidth.use();
  return (
    <Column width={width} border={{ left: side(palette.border) }} background={palette.bg} style={PINNED}>
      <Column weight={1} style={SCROLL}>
        <SidebarBody {...props} />
      </Column>
      <PaneResizeHandle pane={chatSidebarWidth} edge="left" />
    </Column>
  );
}
