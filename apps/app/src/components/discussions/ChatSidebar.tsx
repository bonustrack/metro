import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { personName, type Chat, type ChatPerson } from '@metro-labs/client/api/chats';
import { routeHash } from '@metro-labs/client/route';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon, type IconName } from '../Icon.js';
import { PaneResizeHandle } from '../shell/PaneResizeHandle.js';
import { side } from '../ui/edges.js';
import { LineRow } from '../ui/LineRow.js';
import { AVATAR_SIZE, CHAT_TOP_BAR, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ActivityDot } from './ActivityDot.js';
import type { AgentFace } from './ChatMessages.js';
import { ChatEffortPicker, ModelName, useChatModel } from './ComposerControls.js';
import { effortAllowed } from '../../lib/chat-effort.js';
import { listTime } from '../../lib/chat-words.js';
import type { ChatWorker } from '../../lib/chat-workers.js';
import { chatSidebarWidth } from '../../lib/pane-width.js';
import { SHRINK, webOnly } from '../../lib/style.js';

const PINNED = webOnly({ position: 'sticky', top: CHAT_TOP_BAR, height: `calc(100vh - ${String(CHAT_TOP_BAR)}px)`, zIndex: 2 });
const SCROLL = webOnly({ overflowY: 'auto', minHeight: 0 });
const MEMBER_ROW = 44;

const styles = StyleSheet.create({
  caps: { textTransform: 'uppercase', letterSpacing: 1 },
  pull: { marginLeft: -10 },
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

function WorkerEnd({ worker }: { worker: ChatWorker }): ReactNode {
  const palette = useKitPalette();
  if (worker.state === 'working') return <ActivityDot activity="working" />;
  if (worker.state === 'done') return null;
  const failed = worker.state === 'failed';
  return <Icon name={failed ? 'exclamationCircle' : 'close'} size={ICON_SIZE.sm} color={failed ? palette.danger : palette.sub} />;
}

function WorkerRow({ chat, worker, current }: { chat: string; worker: ChatWorker; current: boolean }): ReactNode {
  const trailing = (
    <Row align="center" gap={8}>
      <Text size="3xs" color="secondary">{listTime(worker.at)}</Text>
      <WorkerEnd worker={worker} />
    </Row>
  );
  return <LineRow bleed title={worker.title} trailing={trailing} selected={current} href={routeHash({ kind: 'chat', id: chat, worker: worker.id })} />;
}

export interface WorkerStop {
  running: boolean;
  stopping: boolean;
  error: string | null;
  stop: () => void;
}

function StopWorkers({ control }: { control: WorkerStop }): ReactNode {
  if (!control.running) return null;
  return (
    <Column gap={6} align="start">
      <Button color="secondary" size="sm" label="Stop workers" loading={control.stopping} disabled={control.stopping} onPress={control.stop} />
      {control.error === null ? null : <Text size="sm" color="danger">{control.error}</Text>}
    </Column>
  );
}

function Workers({ chat, workers, current, control }: { chat: string; workers: ChatWorker[]; current: string | null; control: WorkerStop | null }): ReactNode {
  return (
    <Section icon="robot" label="Workers" count={workers.length}>
      {workers.length === 0 ? <Text size="sm" color="secondary">No workers yet.</Text> : <Column>{workers.map((worker) => <WorkerRow key={worker.id} chat={chat} worker={worker} current={worker.id === current} />)}</Column>}
      {control === null ? null : <StopWorkers control={control} />}
    </Section>
  );
}

function Model({ host }: { host: string }): ReactNode {
  const view = useChatModel(host);
  if (view.kind === 'none') return null;
  return (
    <Section icon="brain" label="Model">
      <Row align="center" gap={8}>
        <ModelName view={view} />
      </Row>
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
  control: WorkerStop | null;
}

export function SidebarBody({ chat, people, agent, workers, current, host, status, control }: SidebarProps): ReactNode {
  const live = host !== null && status?.state === 'live';
  return (
    <Column gap={28} padding={{ x: PANE_GUTTER, y: 24 }}>
      <Members chat={chat} people={people} agent={agent} />
      <Workers chat={chat.id} workers={workers} current={current} control={control} />
      {live ? <Model host={host} /> : null}
      {host !== null && effortAllowed(status) ? (
        <Section icon="gauge" label="Effort">
          <Row style={styles.pull}>
            <ChatEffortPicker key={chat.id} chat={chat.id} host={host} />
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
