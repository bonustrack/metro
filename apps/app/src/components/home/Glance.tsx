import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { AccountGroup } from '@metro-labs/client/api/accounts';
import { routeHash } from '@metro-labs/client/route';
import { Item } from '../ui/Item.js';
import { Group } from '../ui/Group.js';
import { Fact, FactSkeleton } from '../ui/Layout.js';
import { SkeletonText, type SkeletonWidth } from '../ui/Skeleton.js';
import type { UseQueryResult } from '@tanstack/react-query';
import type { Machine } from '@metro-labs/client/api/machine';
import { releaseAvailability, type MetroRelease } from '@metro-labs/client/api/metro-release';
import type { ModeInfo } from '@metro-labs/client/api/mode';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { chatsGlance, modelGlance, serverGlance, UPTIME_CAPTION, uptimeGlance, versionGlance, type Glance } from '../../lib/glance.js';
import { useMetroRelease } from '../../lib/metro-release.js';
import { outdatedLine, useOutdatedProvider } from '../../lib/outdated-provider.js';
import { useModelQuery, useOrgModelsQuery } from '../../lib/model-queries.js';
import { useLatestUsageQuery, useMachineQuery, useModeQuery, useSizeQuery } from '../../lib/queries.js';
import { regionShort, sizeValue } from '../../lib/settings-values.js';
import { modelReady } from '../../lib/setup-steps.js';
import { useNow } from '../../lib/use-now.js';

const CLOCK_MS = 60_000;

interface PendingShape {
  value: SkeletonWidth;
  sample?: string;
  caption?: string;
}

const PENDING: PendingShape = { value: 72, sample: 'Zurich · 2 CPUs · 4 GB' };
const MODEL_PENDING: PendingShape = { value: 120, sample: 'Claude subscription · 62% this week' };
const VERSION_PENDING: PendingShape = { value: 72, sample: 'Up to date' };
const UPTIME_PENDING: PendingShape = { value: 40, caption: UPTIME_CAPTION };
const CHANNELS_PENDING: PendingShape = { value: 72, sample: 'Telegram bot, WhatsApp' };
const UNKNOWN: Glance = { subtitle: 'Unknown', value: null };
const CHECK_FAILED = releaseAvailability(null, undefined, true).label;

interface GlanceRow {
  title: string;
  glance: Glance | undefined;
  href: string;
  pending?: PendingShape;
}

function GlanceFact({ title, glance, href, pending = PENDING, last = false }: GlanceRow & { last?: boolean }): ReactNode {
  if (glance === undefined) return <FactSkeleton label={title} value={pending.value} detailSample={pending.sample} detailText={pending.caption} href={href} last={last} />;
  if (glance.value === null) return <Fact label={title} value={glance.subtitle} href={href} last={last} />;
  return <Fact label={title} value={glance.value} valueTone={glance.tone} detail={glance.subtitle} href={href} last={last} />;
}

function GlanceItem({ title, glance, href, pending = PENDING }: GlanceRow): ReactNode {
  if (glance === undefined) return <Item title={title} subtitle={pending.caption} subtitlePending={pending.caption === undefined ? (pending.sample ?? true) : false} trailing={<SkeletonText size="md" width={pending.value} />} href={href} chevron />;
  return <Item title={title} subtitle={glance.subtitle} value={glance.value ?? undefined} valueTone={glance.tone} href={href} />;
}

function usePlace(serverId: string | null): string | null | undefined {
  const read = useSizeQuery(serverId ?? '');
  const size = read.data;
  if (serverId === null) return null;
  if (read.isPending) return undefined;
  if (size?.resizable !== true) return null;
  return [size.region === '' ? '' : regionShort(size.region), sizeValue(size.current)].filter((part) => part !== '').join(' · ');
}

function useServerGlance(serverId: string | null): Glance | undefined {
  const machine = useMachineQuery();
  const usage = useLatestUsageQuery();
  const place = usePlace(serverId);
  if (machine.data === undefined && machine.error !== null) return UNKNOWN;
  if (machine.isPending || usage.isPending || place === undefined) return undefined;
  return serverGlance(machine.data, usage.data?.[serverId ?? ''], place);
}

function versionRow(mode: UseQueryResult<ModeInfo>, release: UseQueryResult<MetroRelease>): Glance | undefined {
  if (mode.data === undefined) return mode.error === null ? undefined : UNKNOWN;
  if (release.isPending) return undefined;
  const glance = versionGlance(mode.data.version, release.data?.latest);
  if (glance === undefined) return UNKNOWN;
  return release.data === undefined ? { ...glance, subtitle: CHECK_FAILED } : glance;
}

function uptimeRow(machine: UseQueryResult<Machine>): Glance | undefined {
  if (machine.data === undefined) return machine.error === null ? undefined : UNKNOWN;
  return uptimeGlance(machine.data);
}

function useOutdatedWords(mode: UseQueryResult<ModeInfo>): string | null | undefined {
  const org = useOrgModelsQuery();
  const outdated = useOutdatedProvider();
  if (org.isPending || mode.isPending) return undefined;
  return outdated === null ? null : outdatedLine(outdated);
}

function gatewayRow(model: UseQueryResult<ModelSettings>, now: number, outdated: string | null | undefined): Glance | undefined {
  if (model.data === undefined) return model.error === null ? undefined : UNKNOWN;
  if (outdated === undefined && !modelReady(model.data)) return undefined;
  return modelGlance(model.data, now, outdated ?? null);
}

function channelsRow(groups: AccountGroup[] | null | undefined): Glance | undefined {
  if (groups === null) return UNKNOWN;
  return groups === undefined ? undefined : chatsGlance(groups);
}

function useRows(project: string, serverId: string | null, groups: AccountGroup[] | null | undefined): GlanceRow[] {
  const now = useNow(CLOCK_MS);
  const model = useModelQuery();
  const machine = useMachineQuery();
  const mode = useModeQuery();
  const outdated = useOutdatedWords(mode);
  const release = useMetroRelease();
  const serverRow = useServerGlance(serverId);
  const server = routeHash({ kind: 'server', project });
  return [
    { title: 'Gateway', glance: gatewayRow(model, now, outdated), href: routeHash({ kind: 'model', project }), pending: MODEL_PENDING },
    { title: 'Metro version', glance: versionRow(mode, release), href: routeHash({ kind: 'agent-settings', project }), pending: VERSION_PENDING },
    { title: 'Server', glance: serverRow, href: server },
    { title: 'Up for', glance: uptimeRow(machine), href: server, pending: UPTIME_PENDING },
    { title: 'Channels', glance: channelsRow(groups), href: routeHash({ kind: 'chats', project }), pending: CHANNELS_PENDING },
  ];
}

interface AtAGlanceProps {
  project: string;
  serverId: string | null;
  groups: AccountGroup[] | null | undefined;
  name?: string;
  rail?: boolean;
}

export function AtAGlance({ project, serverId, groups, name, rail = false }: AtAGlanceProps): ReactNode {
  const rows = useRows(project, serverId, groups);
  if (!rail)
    return (
      <Group label={name === undefined ? 'About this agent' : `About ${name}`}>
        {rows.map((row) => <GlanceItem key={row.title} {...row} />)}
      </Group>
    );
  return (
    <Column>
      <Text size="xs" color="secondary">{name === undefined ? 'About this agent' : `About ${name}`}</Text>
      {rows.map((row, index) => <GlanceFact key={row.title} {...row} last={index === rows.length - 1} />)}
    </Column>
  );
}
