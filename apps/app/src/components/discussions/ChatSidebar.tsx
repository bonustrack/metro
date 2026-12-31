import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Channel } from '@metro-labs/client/api/chat-channel';
import { type Chat, type ChatModelUse, type ChatPerson, type ChatSpend } from '@metro-labs/client/api/chats';
import { dollarsWords } from '@metro-labs/client/api/gateway-usage';
import { PROVIDERS } from '@metro-labs/client/api/model';
import { modelSite } from '@metro-labs/client/api/providers';
import { routeHash } from '@metro-labs/client/route';
import { PointMenu, type MenuItem } from '../Dropdown.js';
import { RouteLink } from '../RouteLink.js';
import { PaneResizeHandle } from '../shell/PaneResizeHandle.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { side } from '../ui/edges.js';
import { useHover } from '../ui/hover.js';
import { LineRow } from '../ui/LineRow.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE, CHAT_TOP_BAR, PANE_GUTTER } from '../ui/sizes.js';
import { ActivityDot, ElapsedWords, EndedMark } from './ActivityDot.js';
import { Ago } from './Ago.js';
import { BudgetRow } from './ChatBudget.js';
import { ChatMachine } from './ChatMachine.js';
import { ChatMembers, MEMBER_ROW, PrivateMembers, type AgentMember } from './ChatMembers.js';
import { ChatNotes } from './ChatNotes.js';
import { SIDE_BODY_TOP, SideFilter } from './ChatSideFilter.js';
import { SideSection } from './ChatSideSection.js';
import { ChatTagSections, ChatTagsSkeleton } from './ChatTags.js';
import { ModelLogo } from './ModelLogo.js';
import { stopLabel, useStopsAll, type WorkerStop } from './WorkerView.js';
import { useWorkerAt, type WorkerAt } from './WorkerPath.js';
import { sideSections, tagSectionsShown, useSideView } from '../../lib/chat-side-view.js';
import { chatModelsUsed, modelUsedKey, shownWorkers, tokenWords, usageWords, workerModelsUsed, workerSpend, type ChatWorker, type ModelUsed } from '../../lib/chat-workers.js';
import { chatSidebarWidth } from '../../lib/pane-width.js';
import { belowBanner, screenLess, SHRINK, webOnly } from '../../lib/style.js';
import { useWorkerNav } from '../../lib/worker-nav.js';

const PINNED = webOnly({ position: 'sticky', top: belowBanner(CHAT_TOP_BAR), height: screenLess(CHAT_TOP_BAR), zIndex: 2 });
const SCROLL = webOnly({ overflowY: 'auto', minHeight: 0 });
const USAGE_ROW = 28;
const USAGE_GAP = 10;
const MODEL_GAP = 8;
const SIDE_GAP = 18;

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
  const nav = useWorkerNav(chat);
  const stops = useStopItems(worker, stop);
  const items = worker.state === 'working' && under === undefined ? stops : [];
  const trailing = <WorkerMark worker={worker} timed={under === undefined} />;
  const path = under === undefined ? worker.id : `${under}/${worker.id}`;
  return (
    <>
      <LineRow bleed title={worker.title} muted={worker.state !== 'working'} trailing={trailing} selected={current || menuAt !== null} to={nav.to(path)} onContextMenu={items.length === 0 ? undefined : setMenuAt} />
      {menuAt === null ? null : <PointMenu at={menuAt} items={items} onClose={() => { setMenuAt(null); }} />}
    </>
  );
}

function SubWorkers({ chat, at }: { chat: string; at: WorkerAt }): ReactNode {
  if (at.subs.length === 0) return null;
  const under = at.path.join('/');
  return (
    <SideSection id="workers" icon="agents" label="Workers" count={at.subs.length}>
      <Column>{at.subs.map((worker) => <WorkerRow key={worker.id} chat={chat} worker={worker} current={false} stop={null} under={under} />)}</Column>
    </SideSection>
  );
}

const WORKERS_SHOWN = 5;

function Workers({ chat, workers, current, stop }: { chat: string; workers: ChatWorker[]; current: string | null; stop: WorkerStop | null }): ReactNode {
  const at = useWorkerAt();
  const shown = shownWorkers(workers);
  if (at.path.length > 0) return <SubWorkers chat={chat} at={at} />;
  if (shown.length === 0) return null;
  return (
    <SideSection id="workers" icon="agents" label="Workers" count={shown.length}>
      <Column>{shown.slice(0, WORKERS_SHOWN).map((worker) => <WorkerRow key={worker.id} chat={chat} worker={worker} current={worker.id === current} stop={stop} />)}</Column>
    </SideSection>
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
  const face = site === null ? <Text size="sm" numberOfLines={1}>{name}</Text> : <ModelLogo site={site} name={name} />;
  const spoken = said.join(', ');
  if (used.connection === null) {
    return (
      <Pressable accessible accessibilityLabel={spoken} onHoverIn={tip.onHoverIn} onHoverOut={tip.onHoverOut}>
        {face}
      </Pressable>
    );
  }
  return (
    <RouteLink to={routeHash({ kind: 'org-model', id: used.connection })} label={spoken} onHoverIn={tip.onHoverIn} onHoverOut={tip.onHoverOut} onPress={() => { tip.onHoverOut(); }}>
      {face}
    </RouteLink>
  );
}

function UsageRow({ label, words, spoken }: { label: string; words: string; spoken: string }): ReactNode {
  return (
    <Row align="center" gap={USAGE_GAP} height={USAGE_ROW}>
      <Text size="sm" color="secondary">{label}</Text>
      <Text size="sm" accessibilityLabel={spoken}>{words}</Text>
    </Row>
  );
}

function ModelUsage({ used, names, budget }: { used: readonly ModelUsed[]; names: ReadonlyMap<string, string>; budget: ReactNode }): ReactNode {
  const tokens = used.reduce((sum, one) => sum + one.tokens, 0);
  const micros = used.reduce((sum, one) => sum + one.micros, 0);
  return (
    <SideSection id="usage" icon="gauge" label="Usage">
      <Column>
        <Row align="center" gap={USAGE_GAP} minHeight={USAGE_ROW}>
          <Text size="sm" color="secondary">{used.length > 1 ? 'Models' : 'Model'}</Text>
          <Row align="center" gap={MODEL_GAP} wrap style={SHRINK}>
            {used.map((one) => <ModelMark key={modelUsedKey(one)} used={one} name={nameOf(one, names)} />)}
          </Row>
        </Row>
        <UsageRow label="Tokens" words={tokenWords(tokens)} spoken={`${String(tokens)} tokens`} />
        {micros > 0 ? <UsageRow label="Cost" words={dollarsWords(micros)} spoken={`${dollarsWords(micros)} spent`} /> : null}
        {budget}
      </Column>
    </SideSection>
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

function PlainUsage({ tokens, spend, budget }: Pick<UsageProps, 'tokens' | 'spend'> & { budget: ReactNode }): ReactNode {
  const { shown, spent } = usePlainUsage(tokens, spend);
  if (shown === null && spent === null && budget === null) return null;
  return (
    <SideSection id="usage" icon="gauge" label="Usage">
      <Column>
        {shown === null ? null : <UsageRow label="Tokens" words={tokenWords(shown)} spoken={`${String(shown)} tokens`} />}
        {spent === null ? null : <UsageRow label="Cost" words={dollarsWords(spent)} spoken={`${dollarsWords(spent)} spent`} />}
        {budget}
      </Column>
    </SideSection>
  );
}

function Usage({ tokens, spend, models, names, chat, channel }: UsageProps & Pick<SidebarProps, 'chat' | 'channel'>): ReactNode {
  const at = useWorkerAt();
  const row = chat === null || channel === null || at.path.length > 0 ? null : <BudgetRow chat={chat} budget={channel.budget} />;
  const used = at.path.length === 0 ? chatModelsUsed(models) : workerModelsUsed(models, at.current?.agent ?? null);
  return used.length > 0 ? <ModelUsage used={used} names={names} budget={row} /> : <PlainUsage tokens={tokens} spend={spend} budget={row} />;
}

export interface SidebarProps {
  chat: Chat | null;
  people: ChatPerson[];
  agents: readonly AgentMember[];
  agentId: string;
  workers: ChatWorker[];
  current: string | null;
  stop: WorkerStop | null;
  tokens: number | null;
  spend: ChatSpend | null;
  models: readonly ChatModelUse[];
  names: ReadonlyMap<string, string>;
  channel: Pick<Channel, 'budget' | 'notes'> | null;
}

function ChatSections({ chat, people, agents, channel }: Pick<SidebarProps, 'chat' | 'people' | 'agents' | 'channel'>): ReactNode {
  const view = useSideView();
  const members = !view.hidden.has('members');
  if (chat === null) return members ? <PrivateMembers people={people} agents={agents} corner /> : null;
  return (
    <>
      {members ? <ChatMembers chat={chat} people={people} agents={agents} corner /> : null}
      <ChatTagSections chat={chat} kinds={tagSectionsShown(view, chat.tags)} corner={!members} />
      {view.hidden.has('notes') || !channel?.notes ? null : <ChatNotes chat={chat.id} notes={channel.notes} agents={agents} />}
    </>
  );
}

export function SidebarBody({ chat, people, agents, agentId, workers, current, stop, tokens, spend, models, names, channel }: SidebarProps): ReactNode {
  const view = useSideView();
  const [over, hover] = useHover();
  return (
    <View onPointerEnter={hover.onHoverIn} onPointerMove={hover.onHoverIn} onPointerLeave={hover.onHoverOut}>
      <SideFilter over={over} sections={sideSections(chat === null, channel !== null)} isPrivate={chat === null} onClose={hover.onHoverOut} />
      <Column gap={SIDE_GAP} padding={{ x: PANE_GUTTER, y: SIDE_BODY_TOP }}>
        <ChatSections chat={chat} people={people} agents={agents} channel={channel} />
        {view.hidden.has('workers') ? null : <Workers chat={chat?.id ?? ''} workers={workers} current={current} stop={stop} />}
        {view.hidden.has('usage') ? null : <Usage tokens={tokens} spend={spend} models={models} names={names} chat={chat} channel={channel} />}
        {channel !== null || view.hidden.has('machine') ? null : <ChatMachine agent={agentId} />}
      </Column>
    </View>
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
  const view = useSideView();
  return (
    <SidebarFrame>
      <Column gap={SIDE_GAP} padding={{ x: PANE_GUTTER, y: SIDE_BODY_TOP }}>
        {view.hidden.has('members') ? null : (
          <SideSection id="members" icon="users" label="Members">
            <Skeleton>
              <Column>{MEMBERS_PENDING.map((name) => <MemberPending key={name} name={name} />)}</Column>
            </Skeleton>
          </SideSection>
        )}
        <ChatTagsSkeleton kinds={tagSectionsShown(view, null)} />
      </Column>
    </SidebarFrame>
  );
}
