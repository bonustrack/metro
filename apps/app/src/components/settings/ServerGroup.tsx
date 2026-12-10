import { type ReactNode } from 'react';
import { latestLine } from '@metro-labs/client/api/latest-usage';
import { serverLabel, type BoxServer } from '@metro-labs/client/api/servers';
import { jobRunning, phaseText } from '@metro-labs/client/api/size';
import { growRunning, growText, type StorageView } from '@metro-labs/client/api/storage';
import { routeHash } from '@metro-labs/client/route';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { PowerRows } from './Power.js';
import { VersionRow } from './VersionRow.js';
import { useClaudeSessionQuery, useLatestUsageQuery, useServerStatus, useSizeQuery, useStorageQuery } from '../../lib/queries.js';
import { healthValue, regionShort, sizeValue, storageValue } from '../../lib/settings-values.js';
import { useTechnicalDetails } from '../../lib/technical.js';

interface Rows {
  server: BoxServer;
  href: string;
  technical: boolean;
}

const PENDING = { health: 56, size: 120, region: 64, storage: 136 } as const;

const onAws = (server: BoxServer): boolean => server.instanceId !== null;

const settled = (query: { data: unknown; error: unknown }): boolean => query.data !== undefined || query.error !== null;

const awaiting = (server: BoxServer, query: { error: unknown }): boolean => onAws(server) && query.error === null;

const healthKnown = (state: string | undefined, reads: boolean): boolean => state !== undefined && (state !== 'live' || reads);

function useHealthReads(server: BoxServer): { state: string | undefined; running: boolean | undefined; disk: number | null; usage: string | undefined; settled: boolean } {
  const status = useServerStatus(server.host);
  const session = useClaudeSessionQuery();
  const latest = useLatestUsageQuery();
  const usage = latest.data?.[server.id];
  return { state: status.data?.state, running: session.data?.running, disk: usage?.disk ?? null, usage: usage === undefined ? undefined : latestLine(usage), settled: settled(session) && settled(latest) };
}

function storageNote(storage: Extract<StorageView, { growable: true }>, technical: boolean): string | undefined {
  if (storage.job !== null && growRunning(storage.job)) return growText(storage.job);
  return technical ? storage.type : undefined;
}

function PendingRow({ title, value, href, technical }: { title: string; value: number; href?: string; technical: boolean }): ReactNode {
  return <Item title={title} subtitlePending={technical} trailing={<SkeletonText size="md" width={value} />} chevron={href !== undefined} href={href} />;
}

function HealthRow({ server, href, technical }: Rows): ReactNode {
  const reads = useHealthReads(server);
  const health = healthValue({ state: reads.state, running: reads.running, disk: reads.disk });
  const known = healthKnown(reads.state, reads.settled);
  const pending = known ? undefined : <SkeletonText size="md" width={PENDING.health} />;
  const reading = technical && onAws(server) && !reads.settled;
  return <Item title="Health" subtitle={technical ? reads.usage : undefined} subtitlePending={reading} value={known ? health.text : undefined} valueTone={health.tone} trailing={pending} chevron href={href} />;
}

function SizeRow({ server, href, technical }: Rows): ReactNode {
  const query = useSizeQuery(server.id);
  const size = query.data;
  if (size === undefined) return awaiting(server, query) ? <PendingRow title="Size" value={PENDING.size} href={href} technical={technical} /> : null;
  if (size?.resizable !== true) return null;
  const note = jobRunning(size.job) && size.job !== null ? phaseText(size.job) : technical ? size.type : undefined;
  return <Item title="Size" subtitle={note} value={sizeValue(size.current)} href={href} />;
}

function RegionRow({ server, technical }: Rows): ReactNode {
  const query = useSizeQuery(server.id);
  const size = query.data;
  if (size === undefined) return awaiting(server, query) ? <PendingRow title="Region" value={PENDING.region} technical={technical} /> : null;
  if (size?.resizable !== true || size.region === '') return null;
  return <Item title="Region" subtitle={technical ? size.region : undefined} value={regionShort(size.region)} />;
}

function StorageRow({ server, href, technical }: Rows): ReactNode {
  const query = useStorageQuery(server.id);
  const storage = query.data;
  const disk = useLatestUsageQuery().data?.[server.id]?.disk ?? null;
  if (storage === undefined) return awaiting(server, query) ? <PendingRow title="Storage" value={PENDING.storage} href={href} technical={technical} /> : null;
  if (storage?.growable !== true) return null;
  return <Item title="Storage" subtitle={storageNote(storage, technical)} value={storageValue(storage.sizeGib, disk)} href={href} />;
}

export function ServerGroup({ server, project }: { server: BoxServer; project: string }): ReactNode {
  const technical = useTechnicalDetails();
  const rows: Rows = { server, href: routeHash({ kind: 'server', project }), technical };
  return (
    <Group label="Server">
      <HealthRow {...rows} />
      <SizeRow {...rows} />
      <StorageRow {...rows} />
      <RegionRow {...rows} />
      <VersionRow />
      <PowerRows name={serverLabel(server)} />
    </Group>
  );
}
