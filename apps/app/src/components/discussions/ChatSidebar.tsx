import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { personName, type Chat, type ChatModelUse, type ChatPerson, type ChatSpend } from '@metro-labs/client/api/chats';
import { dollarsWords } from '@metro-labs/client/api/gateway-usage';
import { PROVIDERS } from '@metro-labs/client/api/model';
import { modelSite } from '@metro-labs/client/api/providers';
import { routeHash } from '@metro-labs/client/route';
import { AgentAvatar } from '../AgentAvatar.js';
import { PointMenu, type MenuItem } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { PaneResizeHandle } from '../shell/PaneResizeHandle.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { CountPill } from '../ui/CountPill.js';
import { side } from '../ui/edges.js';
import { useHover } from '../ui/hover.js';
import { LineRow } from '../ui/LineRow.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE, CHAT_TOP_BAR, ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { ActivityDot, ElapsedWords, EndedMark } from './ActivityDot.js';
import { Ago } from './Ago.js';
import type { AgentFace } from './ChatMessages.js';
import { arrowShown, SectionChevron } from './ChatSectionHead.js';
import { ChatTagSections, ChatTagsSkeleton } from './ChatTags.js';
import { ModelLogo } from './ModelLogo.js';
import { stopLabel, useStopsAll, type WorkerStop } from './WorkerView.js';
import { useWorkerAt, type WorkerAt } from './WorkerPath.js';
import { toggleChatSection, useCollapsedSections, type ChatSection } from '../../lib/chat-sections.js';
import { chatModelsUsed, shownWorkers, tokenWords, usageWords, workerModelsUsed, workerSpend, type ChatWorker, type ModelUsed } from '../../lib/chat-workers.js';
import { chatSidebarWidth } from '../../lib/pane-width.js';
import { SHRINK, webOnly } from '../../lib/style.js';

const PINNED = webOnly({ position: 'sticky', top: CHAT_TOP_BAR, height: `calc(100vh - ${String(CHAT_TOP_BAR)}px)`, zIndex: 2 });
const SCROLL = webOnly({ overflowY: 'auto', minHeight: 0 });
const MEMBER_ROW = 44;
const USAGE_ROW = 28;
const MODEL_GAP = 8;
const SECTION_HEAD = 20;

const styles = StyleSheet.create({
  caps: { textTransform: 'uppercase', letterSpacing: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, height: SECTION_HEAD },
  pressed: { opacity: 0.7 },
});

function Section({ id, icon, label, count, children }: { id: ChatSection; icon: IconName; label: string; count?: number; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const collapsed = useCollapsedSections().has(id);
  const [over, section] = useHover();
  const [hovered, hover] = useHover();
  const color = hovered ? palette.link : palette.sub;
  return (
    <View onPointerEnter={section.onHoverIn} onPointerLeave={section.onHoverOut}>
      <Column gap={10}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: !collapsed }} accessibilityLabel={label} onPress={() => { toggleChatSection(id); }}
          onHoverIn={hover.onHoverIn} onHoverOut={hover.onHoverOut} style={({ pressed }) => [styles.head, pressed ? styles.pressed : null]}>
          <Icon name={icon} size={ICON_SIZE.sm} color={color} />
          <Text size="2xs" color={hovered ? 'link' : 'secondary'} style={styles.caps}>{label}</Text>
          {count === undefined ? null : <CountPill count={count} soft />}
          <SectionChevron collapsed={collapsed} shown={arrowShown(collapsed, over, hovered)} color={color} />
        </Pressable>
        {collapsed ? null : children}
      </Column>
    </View>
  );
}

function Member({ seed, picture, name, owner }: { seed: string; picture: string | null; name: string; owner: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={12} height={MEMBER_ROW}>
      <AgentAvatar seed={seed} src={picture} size={AVATAR_SIZE.row} />
      <Text size="sm" numberOfLines={1} style={SHRINK}>{name}</Text>
      {owner ? <Icon name="crown" size={ICON_SIZE.sm} color={palette.sub} /> : null}
    </Row>
  );
}

function Members({ chat, people, agent }: { chat: Chat; people: ChatPerson[]; agent: AgentFace }): ReactNode {
  const ids = [chat.createdBy, ...chat.members.filter((id) => id !== chat.createdBy)];
  return (
    <Section id="members" icon="users" label="Members" count={ids.length + 1}>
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

function WorkerTime({ worker }: { worker: ChatWorker }): ReactNode {
  if (worker.state !== 'working') return <Ago at={worker.ended ?? worker.at} />;
  return worker.since === null ? <Ago at={worker.at} /> : <ElapsedWords since={worker.since} />;
}

function WorkerMark({ worker, timed }: { worker: ChatWorker; timed: boolean }): ReactNode {
  if (worker.state !== 'working') {
    return (
      <Row align="center" gap={8}>
        {timed ? <WorkerTime worker={worker} /> : null}
        <EndedMark state={worker.state} />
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
    <Section id="workers" icon="agents" label="Workers" count={at.subs.length}>
      <Column>{at.subs.map((worker) => <WorkerRow key={worker.id} chat={chat} worker={worker} current={false} stop={null} under={under} />)}</Column>
    </Section>
  );
}

const WORKERS_SHOWN = 5;

function Workers({ chat, workers, current, stop }: { chat: string; workers: ChatWorker[]; current: string | null; stop: WorkerStop | null }): ReactNode {
  const at = useWorkerAt();
  const shown = shownWorkers(workers, Date.now());
  if (at.path.length > 0) return <SubWorkers chat={chat} at={at} />;
  if (shown.length === 0) return null;
  return (
    <Section id="workers" icon="agents" label="Workers" count={shown.length}>
      <Column>{shown.slice(0, WORKERS_SHOWN).map((worker) => <WorkerRow key={worker.id} chat={chat} worker={worker} current={worker.id === current} stop={stop} />)}</Column>
    </Section>
  );
}

const nameOf = (used: ModelUsed, names: ReadonlyMap<string, string>): string => names.get(used.model) ?? used.model;

function ModelMark({ used, name }: { used: ModelUsed; name: string }): ReactNode {
  const known = PROVIDERS.find((one) => one.id === used.provider);
  const provider = known?.label ?? used.provider;
  const words = used.tokens > 0 || used.micros > 0 ? usageWords(used.tokens, used.micros) : null;
  const said = [name, provider, words].filter((piece): piece is string => piece !== null);
  const site = modelSite(used.model, known?.id);
  const tip = topTip(said.join(' · '));
  useEffect(() => hideRailTip, []);
  return (
    <Pressable accessible accessibilityLabel={said.join(', ')} onHoverIn={tip.onHoverIn} onHoverOut={tip.onHoverOut}>
      {site === null ? <Text size="sm" numberOfLines={1}>{name}</Text> : <ModelLogo site={site} name={name} />}
    </Pressable>
  );
}

function UsageRow({ label, words, spoken }: { label: string; words: string; spoken: string }): ReactNode {
  return (
    <Row align="center" justify="spaceBetween" height={USAGE_ROW}>
      <Text size="sm" color="secondary">{label}</Text>
      <Text size="sm" accessibilityLabel={spoken}>{words}</Text>
    </Row>
  );
}

function ModelUsage({ used, names }: { used: readonly ModelUsed[]; names: ReadonlyMap<string, string> }): ReactNode {
  const tokens = used.reduce((sum, one) => sum + one.tokens, 0);
  const micros = used.reduce((sum, one) => sum + one.micros, 0);
  return (
    <Section id="usage" icon="gauge" label="Usage">
      <Column>
        <Row align="center" justify="spaceBetween" gap={12} minHeight={USAGE_ROW}>
          <Text size="sm" color="secondary">{used.length > 1 ? 'Models' : 'Model'}</Text>
          <Row align="center" justify="end" gap={MODEL_GAP} wrap style={SHRINK}>
            {used.map((one) => <ModelMark key={`${one.provider ?? ''}/${one.model}`} used={one} name={nameOf(one, names)} />)}
          </Row>
        </Row>
        <UsageRow label="Tokens" words={tokenWords(tokens)} spoken={`${String(tokens)} tokens`} />
        {micros > 0 ? <UsageRow label="Cost" words={dollarsWords(micros)} spoken={`${dollarsWords(micros)} spent`} /> : null}
      </Column>
    </Section>
  );
}

interface UsageProps {
  tokens: number | null;
  spend: ChatSpend | null;
  models: readonly ChatModelUse[];
  names: ReadonlyMap<string, string>;
}

function usePlainUsage(tokens: number | null, spend: ChatSpend | null): { shown: number | null; spent: number | null } {
  const at = useWorkerAt();
  if (at.path.length === 0) return { shown: tokens, spent: spend?.micros ?? null };
  return { shown: at.tokens, spent: workerSpend(spend, at.current?.agent ?? null) };
}

function PlainUsage({ tokens, spend }: Pick<UsageProps, 'tokens' | 'spend'>): ReactNode {
  const { shown, spent } = usePlainUsage(tokens, spend);
  if (shown === null && spent === null) return null;
  return (
    <Section id="usage" icon="gauge" label="Usage">
      <Column>
        {shown === null ? null : <UsageRow label="Tokens" words={tokenWords(shown)} spoken={`${String(shown)} tokens`} />}
        {spent === null ? null : <UsageRow label="Cost" words={dollarsWords(spent)} spoken={`${dollarsWords(spent)} spent`} />}
      </Column>
    </Section>
  );
}

function Usage({ tokens, spend, models, names }: UsageProps): ReactNode {
  const at = useWorkerAt();
  const used = at.path.length === 0 ? chatModelsUsed(models) : workerModelsUsed(models, at.current?.agent ?? null);
  return used.length > 0 ? <ModelUsage used={used} names={names} /> : <PlainUsage tokens={tokens} spend={spend} />;
}

export interface SidebarProps {
  chat: Chat;
  people: ChatPerson[];
  agent: AgentFace;
  workers: ChatWorker[];
  current: string | null;
  stop: WorkerStop | null;
  tokens: number | null;
  spend: ChatSpend | null;
  models: readonly ChatModelUse[];
  names: ReadonlyMap<string, string>;
}

export function SidebarBody({ chat, people, agent, workers, current, stop, tokens, spend, models, names }: SidebarProps): ReactNode {
  return (
    <Column gap={28} padding={{ x: PANE_GUTTER, y: 24 }}>
      <Members chat={chat} people={people} agent={agent} />
      <ChatTagSections chat={chat} />
      <Workers chat={chat.id} workers={workers} current={current} stop={stop} />
      <Usage tokens={tokens} spend={spend} models={models} names={names} />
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
      <SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />
      <SkeletonText size="sm" width={name} />
    </Row>
  );
}

export function ChatSidebarSkeleton(): ReactNode {
  return (
    <SidebarFrame>
      <Column gap={28} padding={{ x: PANE_GUTTER, y: 24 }}>
        <Section id="members" icon="users" label="Members">
          <Skeleton>
            <Column>{MEMBERS_PENDING.map((name) => <MemberPending key={name} name={name} />)}</Column>
          </Skeleton>
        </Section>
        <ChatTagsSkeleton />
      </Column>
    </SidebarFrame>
  );
}
