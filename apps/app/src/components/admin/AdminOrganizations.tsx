import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { routeHash } from '@metro-labs/client/route';
import { namedSegment } from '@metro-labs/client/auth/org-segment';
import { type MenuItem } from '../Dropdown.js';
import { KebabMenu } from '../KebabMenu.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { markRadius } from '../ui/OrgMark.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { AdminHeader } from './AdminHeader.js';
import { OrganizationMark } from './Marks.js';
import { Stats, type Stat } from './Stats.js';
import { Cell, Controls, HeadCell, HeadRow, IdentityFrame, NoMatch, SearchBox, Table, TableRow, TableRowSkeleton, TwoLines, TwoLinesSkeleton } from './Table.js';
import {
  ORGANIZATION_SORT_START,
  filterOrganizations,
  organizationCounts,
  organizationSortValue,
  organizationTie,
  roleWord,
  type AdminOrganization,
  type OrganizationSortKey,
} from '../../lib/admin-people.js';
import { useAdminOrganizationRows } from './organization-rows.js';
import { agoWords, nextSort, sortRows, type SortState } from '../../lib/admin-table.js';
import { goHash } from '../../lib/nav.js';
import { useIsNarrow } from '../../lib/media.js';
import { queryError } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useNow } from '../../lib/use-now.js';

const FLEX: Record<OrganizationSortKey, number> = { name: 2.6, agents: 1.2, role: 1.2, created: 1.2 };
const LABEL: Record<OrganizationSortKey, string> = { name: 'Organization', agents: 'Agents', role: 'You', created: 'Created' };
const COLUMNS: OrganizationSortKey[] = ['name', 'agents', 'role', 'created'];
const PENDING_ORGANIZATIONS = [
  { name: 99, address: 136, agents: 9, online: 47, role: 34, created: 80 },
  { name: 30, address: 77, agents: 9, online: 47, role: 47, created: 74 },
  { name: 53, address: 100, agents: 9, online: 47, role: 80, created: 62 },
  { name: 76, address: 118, agents: 9, online: 47, role: 34, created: 84 },
] as const;
const CARD_PENDING = { title: 76, subtitle: 134, detail: 174 } as const;
const ONLINE_PENDING = 47;
const DETAIL_PENDING = CARD_PENDING.detail;

type PendingOrganization = (typeof PENDING_ORGANIZATIONS)[number];

interface SortProps {
  sort: SortState<OrganizationSortKey>;
  onSort: (key: OrganizationSortKey) => void;
}

interface OrganizationsRead {
  rows: AdminOrganization[] | undefined;
  error: Error | null;
  refetch: () => unknown;
}

const NOT_READ: OrganizationsRead = { rows: undefined, error: null, refetch: () => undefined };

const organizationHref = (row: AdminOrganization): string => routeHash({ kind: 'admin-organization', id: row.id });

export const addressOf = (row: AdminOrganization): string => `metro.box/${row.slug ?? row.id}`;

const agentsWords = (row: AdminOrganization): string => `${String(row.agents)} ${row.agents === 1 ? 'agent' : 'agents'}`;

export const agentsLine = (row: AdminOrganization): string => (row.online === null ? agentsWords(row) : `${agentsWords(row)}, ${String(row.online)} online`);

function Identity({ row }: { row: AdminOrganization }): ReactNode {
  return (
    <IdentityFrame mark={<OrganizationMark name={row.name} avatar={row.avatar} />}>
      <TwoLines top={<Text size="md" numberOfLines={1} style={SHRINK}>{row.name}</Text>} bottom={addressOf(row)} />
    </IdentityFrame>
  );
}

function organizationCell(key: OrganizationSortKey, row: AdminOrganization, now: number): ReactNode {
  if (key === 'name') return <Identity row={row} />;
  if (key === 'agents') return <TwoLines top={String(row.agents)} bottom={row.online === null ? null : `${String(row.online)} online`} bottomPending={row.checking ? ONLINE_PENDING : undefined} />;
  if (key === 'role') return <TwoLines top={roleWord(row)} topTone={row.member ? undefined : 'secondary'} />;
  return <TwoLines top={agoWords(row.createdAt, now)} />;
}

function organizationCellSkeleton(key: OrganizationSortKey, row: PendingOrganization): ReactNode {
  if (key === 'name')
    return (
      <IdentityFrame mark={<SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={markRadius(AVATAR_SIZE.row)} />}>
        <TwoLinesSkeleton topSize="md" top={row.name} bottom={row.address} />
      </IdentityFrame>
    );
  if (key === 'agents') return <TwoLinesSkeleton top={row.agents} bottom={row.online} />;
  return <TwoLinesSkeleton top={key === 'role' ? row.role : row.created} />;
}

function organizationMenu(row: AdminOrganization): MenuItem[] {
  const open: MenuItem = { label: `Open ${row.name}`, icon: 'arrowRight', onSelect: () => { goHash(organizationHref(row)); } };
  if (!row.member) return [open];
  return [open, { label: `Switch to ${row.name}`, icon: 'officeBuilding', onSelect: () => { goHash(`#/${namedSegment(row.id, row.slug)}`); } }];
}

interface ListProps extends SortProps {
  rows: AdminOrganization[];
  now: number;
}

function OrganizationHead({ sort, onSort }: SortProps): ReactNode {
  return (
    <HeadRow>
      {COLUMNS.map((key) => <HeadCell key={key} label={LABEL[key]} column={key} sort={sort} flex={FLEX[key]} onSort={onSort} />)}
    </HeadRow>
  );
}

function OrganizationTable({ rows, sort, onSort, now }: ListProps): ReactNode {
  return (
    <Table>
      <OrganizationHead sort={sort} onSort={onSort} />
      {rows.map((row) => (
        <TableRow key={row.id} href={organizationHref(row)} label={`Open ${row.name}`} menu={<KebabMenu ghost label={`Actions for ${row.name}`} items={organizationMenu(row)} />}>
          {COLUMNS.map((key) => <Cell key={key} flex={FLEX[key]}>{organizationCell(key, row, now)}</Cell>)}
        </TableRow>
      ))}
    </Table>
  );
}

function OrganizationTableSkeleton({ sort, onSort }: SortProps): ReactNode {
  return (
    <Table>
      <OrganizationHead sort={sort} onSort={onSort} />
      <Skeleton>
        {PENDING_ORGANIZATIONS.map((row, index) => (
          <TableRowSkeleton key={index}>
            {COLUMNS.map((key) => <Cell key={key} flex={FLEX[key]}>{organizationCellSkeleton(key, row)}</Cell>)}
          </TableRowSkeleton>
        ))}
      </Skeleton>
    </Table>
  );
}

const phoneDetail = (row: AdminOrganization): string => [agentsLine(row), roleWord(row)].join(' · ');

function OrganizationCards({ rows }: { rows: AdminOrganization[] }): ReactNode {
  return (
    <Rows>
      {rows.map((row) => (
        <Item key={row.id} title={row.name} subtitle={addressOf(row)} detail={phoneDetail(row)} detailPending={row.checking ? DETAIL_PENDING : undefined} leading={<OrganizationMark name={row.name} avatar={row.avatar} size={AVATAR_SIZE.list} />} href={organizationHref(row)} chevron={false} />
      ))}
    </Rows>
  );
}

function OrganizationCardsSkeleton(): ReactNode {
  return (
    <RowsSkeleton rows={PENDING_ORGANIZATIONS.length} title={CARD_PENDING.title} subtitle={CARD_PENDING.subtitle} detail={CARD_PENDING.detail}
      leading={<SkeletonBlock width={AVATAR_SIZE.list} height={AVATAR_SIZE.list} radius={markRadius(AVATAR_SIZE.list)} />} />
  );
}

function OrganizationRows({ rows, query, sort, onSort, now }: SortProps & { rows: AdminOrganization[] | undefined; query: string; now: number }): ReactNode {
  const narrow = useIsNarrow();
  if (rows === undefined) return narrow ? <OrganizationCardsSkeleton /> : <OrganizationTableSkeleton sort={sort} onSort={onSort} />;
  const shown = sortRows(filterOrganizations(rows, query), sort, organizationSortValue, organizationTie);
  return (
    <>
      {shown.length === 0 ? <NoMatch text="No organization matches this search." /> : null}
      {narrow ? <OrganizationCards rows={shown} /> : <OrganizationTable rows={shown} sort={sort} onSort={onSort} now={now} />}
    </>
  );
}

function OrganizationList({ rows, now }: { rows: AdminOrganization[] | undefined; now: number }): ReactNode {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState<OrganizationSortKey>>({ key: 'name', dir: ORGANIZATION_SORT_START.name });
  const onSort = (key: OrganizationSortKey): void => { setSort(nextSort(sort, key, ORGANIZATION_SORT_START)); };
  return (
    <>
      <Controls>
        <SearchBox value={query} placeholder="Search organizations" onChange={setQuery} />
      </Controls>
      <Column>
        <OrganizationRows rows={rows} query={query} sort={sort} onSort={onSort} now={now} />
      </Column>
    </>
  );
}

function organizationStats(rows: AdminOrganization[] | undefined): Stat[] {
  const counts = organizationCounts(rows ?? []);
  const value = (count: number): number | null => (rows === undefined ? null : count);
  return [
    { label: 'Organizations', value: value(counts.total) },
    { label: 'Agents', value: value(counts.agents) },
    { label: 'You are in', value: value(counts.member) },
    { label: 'Without agents', value: value(counts.empty) },
  ];
}

function OrganizationsPage({ read, now }: { read: OrganizationsRead; now: number }): ReactNode {
  useDocumentTitle('Organizations');
  const { rows, error, refetch } = read;
  const counts = organizationCounts(rows ?? []);
  const known = rows !== undefined;
  return (
    <Column gap={28}>
      <AdminHeader tab="organizations" title="Organizations" subtitle={known ? `${String(counts.total)} organizations, ${String(counts.agents)} agents.` : 'Every organization on Metro.'} />
      <Stats stats={organizationStats(rows)} />
      {error !== null ? <ErrorState title="Could not list the organizations" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /> : null}
      {error === null || known ? <OrganizationList rows={rows} now={now} /> : null}
    </Column>
  );
}

export function AdminOrganizations(): ReactNode {
  const now = useNow(60_000);
  const read = useAdminOrganizationRows(now);
  return <OrganizationsPage read={read} now={now} />;
}

export function AdminOrganizationsSkeleton(): ReactNode {
  const now = useNow(60_000);
  return <OrganizationsPage read={NOT_READ} now={now} />;
}
