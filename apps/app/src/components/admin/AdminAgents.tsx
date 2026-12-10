import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Button } from '@stage-labs/kit/react-native/button';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { ErrorState } from '../ui/ErrorState.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { AgentDialogs, canUpdate, useAgentActions } from './AgentActions.js';
import { AGENT_FLEX, AgentCards, AgentHead, AgentTable, BarStack, PhoneTrailingFrame, useAgentColumns } from './AgentRows.js';
import { AdminHeader } from './AdminHeader.js';
import { DotWordSkeleton } from './Marks.js';
import { Stats, type Stat } from './Stats.js';
import { Cell, Controls, FilterMenu, IdentityFrame, NoMatch, SearchBox, Table, TableRowSkeleton, ThinBarSkeleton, TwoLinesSkeleton, type FilterOption } from './Table.js';
import {
  AGENT_SORT_START,
  NO_AGENT_FILTERS,
  STATE_WORD,
  agentCounts,
  agentSortValue,
  agentTie,
  filterAgents,
  organizationChoices,
  versionChoices,
  type AdminAgent,
  type AgentFilters,
  type AgentSortKey,
  type StatusFilter,
  type VersionFilter,
} from '../../lib/admin-agents.js';
import { useAdminAgents } from '../../lib/admin-queries.js';
import { nextSort, sortRows, type SortState } from '../../lib/admin-table.js';
import { shortVersion } from '../../lib/agent-line.js';
import { useIsNarrow } from '../../lib/media.js';
import { queryError } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useNow } from '../../lib/use-now.js';

const TICK_MS = 15_000;
const UNCHECKED_NOTE = 'Not checked: you are not a member of their organization, so Metro cannot read their status, model or version.';
const STATUS_ORDER: StatusFilter[] = ['all', 'online', 'updating', 'offline', 'stopped', 'checking', 'unchecked', 'noserver'];
const PENDING_ROWS = [
  { name: 44, host: 164, organization: 88, status: 40, model: 100, version: 54, seen: 24 },
  { name: 38, host: 158, organization: 40, status: 40, model: 47, version: 54, seen: 60 },
  { name: 72, host: 166, organization: 64, status: 47, model: 114, version: 54, seen: 24 },
  { name: 40, host: 160, organization: 72, status: 40, model: 100, version: 54, seen: 74 },
  { name: 56, host: 162, organization: 52, status: 40, model: 60, version: 48, seen: 24 },
  { name: 36, host: 156, organization: 88, status: 40, model: 100, version: 54, seen: 24 },
] as const;
const CARD_PENDING = { title: 48, subtitle: 140, detail: 150, version: 54, seen: 48 } as const;

type PendingAgent = (typeof PENDING_ROWS)[number];

interface AgentsRead {
  rows: AdminAgent[];
  loading: boolean;
  error: Error | null;
  refetch: () => unknown;
  latest: string | null;
}

interface SortProps {
  sort: SortState<AgentSortKey>;
  onSort: (key: AgentSortKey) => void;
}

const NOT_READ: AgentsRead = { rows: [], loading: true, error: null, refetch: () => undefined, latest: null };

const statusOptions = (): FilterOption<StatusFilter>[] => STATUS_ORDER.map((value) => ({ value, label: value === 'all' ? 'All' : STATE_WORD[value] }));

const sameVersion = (a: VersionFilter, b: VersionFilter): boolean => a.kind === b.kind && (a.kind !== 'is' || b.kind !== 'is' || a.version === b.version);

function versionOptions(rows: AdminAgent[]): FilterOption<VersionFilter>[] {
  return [
    { label: 'All', value: { kind: 'all' } },
    { label: 'Need an update', value: { kind: 'update' } },
    ...versionChoices(rows).map((version): FilterOption<VersionFilter> => ({ label: shortVersion(version), value: { kind: 'is', version } })),
  ];
}

function organizationOptions(rows: AdminAgent[]): FilterOption<string | null>[] {
  return [{ label: 'All', value: null }, ...organizationChoices(rows).map((choice) => ({ label: choice.name, value: choice.id }))];
}

function UpdateAll({ rows, latest, onPress }: { rows: AdminAgent[]; latest: string | null; onPress: () => void }): ReactNode {
  const palette = useKitPalette();
  if (rows.length === 0 || latest === null) return null;
  return <Button color="secondary" icon={<Icon name="update" size={ICON_SIZE.md} color={palette.link} />} label={`Update ${String(rows.length)} ${rows.length === 1 ? 'agent' : 'agents'}`} onPress={onPress} />;
}

function AgentFiltersBar({ rows, filters, onChange }: { rows: AdminAgent[]; filters: AgentFilters; onChange: (filters: AgentFilters) => void }): ReactNode {
  return (
    <Controls>
      <SearchBox value={filters.query} placeholder="Search agents, hosts or organizations" onChange={(query) => { onChange({ ...filters, query }); }} />
      <FilterMenu name="Organization" value={filters.organization} options={organizationOptions(rows)} same={(a, b) => a === b} onChange={(organization) => { onChange({ ...filters, organization }); }} />
      <FilterMenu name="Status" value={filters.status} options={statusOptions()} same={(a, b) => a === b} onChange={(status) => { onChange({ ...filters, status }); }} />
      <FilterMenu name="Metro" value={filters.version} options={versionOptions(rows)} same={sameVersion} onChange={(version) => { onChange({ ...filters, version }); }} />
    </Controls>
  );
}

const listedIn = (read: AgentsRead): boolean => !read.loading && (read.error === null || read.rows.length > 0);

const probedIn = (read: AgentsRead): boolean => listedIn(read) && read.rows.every((row) => row.state !== 'checking');

function subtitleOf(read: AgentsRead): string {
  const { rows } = read;
  if (rows.length === 0 || !listedIn(read)) return 'Every agent on Metro, in every organization.';
  const organizations = new Set(rows.map((row) => row.organizationId)).size;
  return `${String(rows.length)} ${rows.length === 1 ? 'agent' : 'agents'} in ${String(organizations)} ${organizations === 1 ? 'organization' : 'organizations'}.`;
}

function agentStats(read: AgentsRead): Stat[] {
  const counts = agentCounts(read.rows);
  const listed = (count: number): number | null => (listedIn(read) ? count : null);
  const probed = (count: number): number | null => (probedIn(read) ? count : null);
  return [
    { label: 'Agents', value: listed(counts.total) },
    { label: 'Online', value: probed(counts.online), dot: 'success' },
    { label: 'Updating', value: probed(counts.updating) },
    { label: 'Offline', value: probed(counts.offline), dot: 'danger' },
    { label: 'Need an update', value: probed(counts.needsUpdate) },
  ];
}

function agentCellSkeleton(key: AgentSortKey, row: PendingAgent): ReactNode {
  if (key === 'name')
    return (
      <IdentityFrame mark={<SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />}>
        <TwoLinesSkeleton topSize="md" top={row.name} bottom={row.host} />
      </IdentityFrame>
    );
  if (key === 'organization') return <TwoLinesSkeleton top={row.organization} />;
  if (key === 'status') return <DotWordSkeleton width={row.status} />;
  if (key === 'model') return <TwoLinesSkeleton top={row.model} />;
  if (key === 'resources')
    return (
      <BarStack>
        <ThinBarSkeleton />
        <ThinBarSkeleton />
      </BarStack>
    );
  return <TwoLinesSkeleton top={key === 'version' ? row.version : row.seen} />;
}

function AgentTableSkeleton({ sort, onSort }: SortProps): ReactNode {
  const columns = useAgentColumns();
  return (
    <Table>
      <AgentHead columns={columns} sort={sort} onSort={onSort} />
      <Skeleton>
        {PENDING_ROWS.map((row, index) => (
          <TableRowSkeleton key={index}>
            {columns.map((key) => (
              <Cell key={key} flex={AGENT_FLEX[key]}>
                {agentCellSkeleton(key, row)}
              </Cell>
            ))}
          </TableRowSkeleton>
        ))}
      </Skeleton>
    </Table>
  );
}

function AgentCardsSkeleton(): ReactNode {
  const trailing = (
    <PhoneTrailingFrame>
      <SkeletonText size="xs" width={CARD_PENDING.version} />
      <SkeletonText size="2xs" width={CARD_PENDING.seen} />
    </PhoneTrailingFrame>
  );
  return (
    <RowsSkeleton rows={PENDING_ROWS.length} title={CARD_PENDING.title} subtitle={CARD_PENDING.subtitle} detail={CARD_PENDING.detail}
      leading={<SkeletonBlock width={AVATAR_SIZE.list} height={AVATAR_SIZE.list} radius={AVATAR_SIZE.list / 2} />} trailing={trailing} />
  );
}

function AgentsBody({ read, skeleton, children }: { read: AgentsRead; skeleton: ReactNode; children: ReactNode }): ReactNode {
  if (read.error !== null && read.rows.length === 0) return <ErrorState title="Could not list the agents" text={queryError(read.error, 'Metro did not answer.')} onRetry={read.refetch} />;
  if (read.loading && read.rows.length === 0) return skeleton;
  return children;
}

function AgentsPage({ read, now }: { read: AgentsRead; now: number }): ReactNode {
  useDocumentTitle('Agents');
  const narrow = useIsNarrow();
  const actions = useAgentActions();
  const [filters, setFilters] = useState<AgentFilters>(NO_AGENT_FILTERS);
  const [sort, setSort] = useState<SortState<AgentSortKey>>({ key: 'status', dir: AGENT_SORT_START.status });
  const onSort = (key: AgentSortKey): void => { setSort(nextSort(sort, key, AGENT_SORT_START)); };
  const { rows, latest } = read;
  const shown = sortRows(filterAgents(rows, filters), sort, agentSortValue, agentTie);
  const updatable = rows.filter((row) => canUpdate(row) && actions.notes[row.key] === undefined);
  return (
    <Column gap={28}>
      <AdminHeader tab="agents" title="Agents" subtitle={subtitleOf(read)}
        action={<UpdateAll rows={updatable} latest={latest} onPress={() => { actions.ask({ kind: 'update-all', rows: updatable }); }} />} />
      <Stats stats={agentStats(read)} />
      <AgentFiltersBar rows={rows} filters={filters} onChange={setFilters} />
      <AgentsBody read={read} skeleton={narrow ? <AgentCardsSkeleton /> : <AgentTableSkeleton sort={sort} onSort={onSort} />}>
        {shown.length === 0 ? <NoMatch text="No agent matches these filters." /> : null}
        {narrow ? <AgentCards rows={shown} now={now} actions={actions} /> : <AgentTable rows={shown} sort={sort} onSort={onSort} now={now} actions={actions} latest={latest} />}
        {shown.some((row) => !row.member) ? <NoMatch text={UNCHECKED_NOTE} /> : null}
      </AgentsBody>
      <AgentDialogs actions={actions} latest={latest} />
    </Column>
  );
}

export function AdminAgents(): ReactNode {
  const now = useNow(TICK_MS);
  const { rows, dashboard, everyAgent, latest } = useAdminAgents(now);
  const read: AgentsRead = { rows, loading: everyAgent.isPending || dashboard.loading, error: everyAgent.error, refetch: everyAgent.refetch, latest };
  return <AgentsPage read={read} now={now} />;
}

export function AdminAgentsSkeleton(): ReactNode {
  const now = useNow(TICK_MS);
  return <AgentsPage read={NOT_READ} now={now} />;
}
