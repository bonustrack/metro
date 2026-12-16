import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { AccountGroup } from '@metro-labs/client/api/accounts';
import { boxesOf } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import { Item } from '../ui/Item.js';
import { Group } from '../ui/Group.js';
import { Fact, FactSkeleton } from '../ui/Layout.js';
import { SkeletonText, type SkeletonWidth } from '../ui/Skeleton.js';
import type { UseQueryResult } from '@tanstack/react-query';
import type { ModeInfo } from '@metro-labs/client/api/mode';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { chatsGlance, modelGlance, serverGlance, type Glance } from '../../lib/glance.js';
import { machineAt } from '../../lib/machines.js';
import { outdatedLine, useOutdatedProvider } from '../../lib/outdated-provider.js';
import { useModelQuery, useOrgModelsQuery } from '../../lib/model-queries.js';
import { useLatestUsageQuery, useMachineQuery, useModeQuery, useServersQuery, useSizeQuery } from '../../lib/queries.js';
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
const CHANNELS_PENDING: PendingShape = { value: 72, sample: 'Telegram bot, WhatsApp' };
const UNKNOWN: Glance = { subtitle: 'Unknown', value: null };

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

function useMachineRow(serverId: string | null): GlanceRow[] {
  const glance = useServerGlance(serverId);
  const server = boxesOf(useServersQuery().data ?? []).find((box) => box.id === serverId);
  return server?.machine === true ? [{ title: 'Machine', glance, href: routeHash(machineAt(server.id)) }] : [];
}

function useRows(project: string, serverId: string | null, groups: AccountGroup[] | null | undefined): GlanceRow[] {
  const now = useNow(CLOCK_MS);
  const model = useModelQuery();
  const outdated = useOutdatedWords(useModeQuery());
  const machine = useMachineRow(serverId);
  return [
    { title: 'Gateway', glance: gatewayRow(model, now, outdated), href: routeHash({ kind: 'model', project }), pending: MODEL_PENDING },
    ...machine,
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
