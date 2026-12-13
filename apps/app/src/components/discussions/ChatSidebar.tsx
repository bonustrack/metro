import { type ReactNode, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { personName, type Chat, type ChatPerson } from '@metro-labs/client/api/chats';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { PointMenu, type MenuItem } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { PaneResizeHandle } from '../shell/PaneResizeHandle.js';
import { side } from '../ui/edges.js';
import { LineRow } from '../ui/LineRow.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE, CHAT_TOP_BAR, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ActivityDot, ElapsedWords } from './ActivityDot.js';
import { Ago } from './Ago.js';
import type { AgentFace } from './ChatMessages.js';
import { stopLabel, useStopsAll, type WorkerStop } from './WorkerView.js';
import { useWorkerAt, type WorkerAt } from './WorkerPath.js';
import { shownWorkers, tokenWords, type ChatWorker, type WorkerState } from '../../lib/chat-workers.js';
import { chatSidebarWidth } from '../../lib/pane-width.js';
import { SHRINK, webOnly } from '../../lib/style.js';

const PINNED = webOnly({ position: 'sticky', top: CHAT_TOP_BAR, height: `calc(100vh - ${String(CHAT_TOP_BAR)}px)`, zIndex: 2 });
const SCROLL = webOnly({ overflowY: 'auto', minHeight: 0 });
const MEMBER_ROW = 44;
const USAGE_ROW = 28;

const styles = StyleSheet.create({
  caps: { textTransform: 'uppercase', letterSpacing: 1 },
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

function useStopItems(worker: ChatWorker, stop: WorkerStop | null): MenuItem[] {
  const all = useStopsAll();
  if (stop === null || all === null) return [];
  return [{ label: stopLabel(all), icon: 'close', danger: true, onSelect: () => { stop.ask(worker.id, all); } }];
}

const ENDED_ICON: Record<Exclude<WorkerState, 'working'>, IconName> = { done: 'check', failed: 'exclamationCircle', stopped: 'close' };

function WorkerTime({ worker }: { worker: ChatWorker }): ReactNode {
  if (worker.state !== 'working') return <Ago at={worker.ended ?? worker.at} />;
  return worker.since === null ? <Ago at={worker.at} /> : <ElapsedWords since={worker.since} />;
}

function WorkerMark({ worker, timed }: { worker: ChatWorker; timed: boolean }): ReactNode {
  const palette = useKitPalette();
  if (worker.state !== 'working') {
    return (
      <Row align="center" gap={8}>
        {timed ? <WorkerTime worker={worker} /> : null}
        <Icon name={ENDED_ICON[worker.state]} size={ICON_SIZE.sm} color={worker.state === 'done' ? palette.success : palette.danger} />
      </Row>
    );
  }
  return (
    <Row align="center" gap={8}>
      {timed ? <WorkerTime worker={worker} /> : null}
      <ActivityDot activity="working" />
    </Row>
  );
}

interface WorkerRowProps {
  chat: string;
  worker: ChatWorker;
  current: boolean;
  stop: WorkerStop | null;
  under?: string;
}

function WorkerRow({ chat, worker, current, stop, under }: WorkerRowProps): ReactNode {
  const [menuAt, setMenuAt] = useState<ContextMenuPoint | null>(null);
  const stops = useStopItems(worker, stop);
  const items = worker.state === 'working' && under === undefined ? stops : [];
  const trailing = <WorkerMark worker={worker} timed={under === undefined} />;
  const path = under === undefined ? worker.id : `${under}/${worker.id}`;
  return (
    <>
      <LineRow bleed title={worker.title} muted={worker.state !== 'working'} trailing={trailing} selected={current || menuAt !== null} href={routeHash({ kind: 'chat', id: chat, worker: path })} onContextMenu={items.length === 0 ? undefined : setMenuAt} />
      {menuAt === null ? null : <PointMenu at={menuAt} items={items} onClose={() => { setMenuAt(null); }} />}
    </>
  );
}

function SubWorkers({ chat, at }: { chat: string; at: WorkerAt }): ReactNode {
  if (at.subs.length === 0) return null;
  const under = at.path.join('/');
  return (
    <Section icon="agents" label="Workers" count={at.subs.length}>
      <Column>{at.subs.map((worker) => <WorkerRow key={worker.id} chat={chat} worker={worker} current={false} stop={null} under={under} />)}</Column>
    </Section>
  );
}

function Workers({ chat, workers, current, stop }: { chat: string; workers: ChatWorker[]; current: string | null; stop: WorkerStop | null }): ReactNode {
  const at = useWorkerAt();
  const shown = shownWorkers(workers, Date.now());
  if (at.path.length > 0) return <SubWorkers chat={chat} at={at} />;
  if (shown.length === 0) return null;
  return (
    <Section icon="agents" label="Workers" count={shown.length}>
      <Column>{shown.map((worker) => <WorkerRow key={worker.id} chat={chat} worker={worker} current={worker.id === current} stop={stop} />)}</Column>
    </Section>
  );
}

function Usage({ tokens }: { tokens: number | null }): ReactNode {
  const at = useWorkerAt();
  const shown = at.path.length > 0 ? (at.current?.tokens ?? null) : tokens;
  if (shown === null) return null;
  return (
    <Section icon="gauge" label="Usage">
      <Row align="center" justify="spaceBetween" height={USAGE_ROW}>
        <Text size="sm" color="secondary">Tokens</Text>
        <Text size="sm" accessibilityLabel={`${String(shown)} tokens`}>{tokenWords(shown)}</Text>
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
  stop: WorkerStop | null;
  tokens: number | null;
}

export function SidebarBody({ chat, people, agent, workers, current, stop, tokens }: SidebarProps): ReactNode {
  return (
    <Column gap={28} padding={{ x: PANE_GUTTER, y: 24 }}>
      <Members chat={chat} people={people} agent={agent} />
      <Workers chat={chat.id} workers={workers} current={current} stop={stop} />
      <Usage tokens={tokens} />
    </Column>
  );
}

function SidebarFrame({ children }: { children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const width = chatSidebarWidth.use();
  return (
    <Column width={width} border={{ left: side(palette.border) }} background={palette.bg} style={PINNED}>
      <Column weight={1} style={SCROLL}>
        {children}
      </Column>
      <PaneResizeHandle pane={chatSidebarWidth} edge="left" />
    </Column>
  );
}

export function ChatSidebar(props: SidebarProps): ReactNode {
  return (
    <SidebarFrame>
      <SidebarBody {...props} />
    </SidebarFrame>
  );
}

const MEMBERS_PENDING = [72, 44] as const;

function MemberPending({ name }: { name: number }): ReactNode {
  return (
    <Row align="center" gap={12} height={MEMBER_ROW}>
      <SkeletonBlock width={AVATAR_SIZE.chat} height={AVATAR_SIZE.chat} radius={AVATAR_SIZE.chat / 2} />
      <SkeletonText size="sm" width={name} />
    </Row>
  );
}

export function ChatSidebarSkeleton(): ReactNode {
  return (
    <SidebarFrame>
      <Column padding={{ x: PANE_GUTTER, y: 24 }}>
        <Section icon="users" label="Members">
          <Skeleton>
            <Column>{MEMBERS_PENDING.map((name) => <MemberPending key={name} name={name} />)}</Column>
          </Skeleton>
        </Section>
      </Column>
    </SidebarFrame>
  );
}
