import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Text } from '@stage-labs/kit/react-native/text';
import type { UserRow } from '@metro-labs/client/api/admin';
import { routeHash } from '@metro-labs/client/route';
import { ErrorState } from '../ui/ErrorState.js';
import { Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { AdminHeader } from './AdminHeader.js';
import { DotWord, DotWordSkeleton, USER_DOT, UserMark } from './Marks.js';
import { Stats } from './Stats.js';
import { Cell, Controls, FilterMenu, HeadCell, HeadRow, IdentityFrame, NoMatch, SearchBox, Table, TableRow, TableRowSkeleton, TwoLines, TwoLinesSkeleton, type FilterOption } from './Table.js';
import { BlockDialog, UserMenu, useUserActions, type UserActions } from './UserActions.js';
import { NO_USER_FILTERS, USER_SORT_START, USER_STATE_WORD, filterUsers, userCounts, userName, userSortValue, userState, userTie, type UserFilters, type UserSortKey, type UserState } from '../../lib/admin-people.js';
import { useAdminUsers } from '../../lib/admin-queries.js';
import { agoWords, nextSort, sortRows, timeOf, type SortState } from '../../lib/admin-table.js';
import { useIsNarrow } from '../../lib/media.js';
import { queryError } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useNow } from '../../lib/use-now.js';

const FLEX: Record<UserSortKey, number> = { name: 2.6, status: 1.2, created: 1.2, seen: 1.2 };
const LABEL: Record<UserSortKey, string> = { name: 'User', status: 'Status', created: 'Signed up', seen: 'Last sign-in' };
const COLUMNS: UserSortKey[] = ['name', 'status', 'created', 'seen'];
const STATES: ('all' | UserState)[] = ['all', 'waitlist', 'approved', 'none', 'rejected'];
const STATUS_OPTIONS: FilterOption<'all' | UserState>[] = STATES.map((value) => ({ value, label: value === 'all' ? 'All' : USER_STATE_WORD[value] }));
const PENDING_USERS = [
  { name: 99, email: 118, status: 47, created: 62, seen: 55 },
  { name: 76, email: 83, status: 47, created: 67, seen: 67 },
  { name: 106, email: 153, status: 80, created: 74, seen: 74 },
  { name: 68, email: 106, status: 54, created: 80, seen: 62 },
  { name: 99, email: 159, status: 54, created: 80, seen: 74 },
  { name: 61, email: 100, status: 54, created: 74, seen: 80 },
] as const;
const CARD_PENDING = { title: 100, subtitle: 134, detail: 54, value: 84 } as const;

type PendingUser = (typeof PENDING_USERS)[number];

interface SortProps {
  sort: SortState<UserSortKey>;
  onSort: (key: UserSortKey) => void;
}

interface UsersRead {
  data: UserRow[] | undefined;
  error: Error | null;
  refetch: () => unknown;
}

const NOT_READ: UsersRead = { data: undefined, error: null, refetch: () => undefined };

const userHref = (user: UserRow): string => routeHash({ kind: 'admin-user', id: user.id });

function OperatorBadge({ user }: { user: UserRow }): ReactNode {
  return user.operator ? <Badge label="Operator" color="secondary" variant="soft" size="2xs" /> : null;
}

function UserIdentity({ user }: { user: UserRow }): ReactNode {
  const name = userName(user);
  return (
    <IdentityFrame mark={<UserMark name={name} picture={user.picture} />}>
      <TwoLines top={<Row align="center" gap={8} minWidth={0}><Text size="md" numberOfLines={1} style={SHRINK}>{name}</Text><OperatorBadge user={user} /></Row>} bottom={user.name === null ? null : user.email} />
    </IdentityFrame>
  );
}

function userCell(key: UserSortKey, user: UserRow, now: number): ReactNode {
  if (key === 'name') return <UserIdentity user={user} />;
  if (key === 'status') return <DotWord color={USER_DOT[userState(user)]} word={USER_STATE_WORD[userState(user)]} />;
  if (key === 'created') return <TwoLines top={agoWords(timeOf(user.createdAt), now)} />;
  return <TwoLines top={agoWords(timeOf(user.lastLoginAt), now)} />;
}

function userCellSkeleton(key: UserSortKey, row: PendingUser): ReactNode {
  if (key === 'name')
    return (
      <IdentityFrame mark={<SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />}>
        <TwoLinesSkeleton topSize="md" top={row.name} bottom={row.email} />
      </IdentityFrame>
    );
  if (key === 'status') return <DotWordSkeleton width={row.status} />;
  return <TwoLinesSkeleton top={key === 'created' ? row.created : row.seen} />;
}

interface ListProps extends SortProps {
  users: UserRow[];
  now: number;
  actions: UserActions;
}

function UserHead({ sort, onSort }: SortProps): ReactNode {
  return (
    <HeadRow>
      {COLUMNS.map((key) => <HeadCell key={key} label={LABEL[key]} column={key} sort={sort} flex={FLEX[key]} onSort={onSort} />)}
    </HeadRow>
  );
}

function UserTable({ users, sort, onSort, now, actions }: ListProps): ReactNode {
  return (
    <Table>
      <UserHead sort={sort} onSort={onSort} />
      {users.map((user) => (
        <TableRow key={user.id} href={userHref(user)} label={`Open ${userName(user)}`} menu={<UserMenu user={user} actions={actions} />}>
          {COLUMNS.map((key) => <Cell key={key} flex={FLEX[key]}>{userCell(key, user, now)}</Cell>)}
        </TableRow>
      ))}
    </Table>
  );
}

function UserTableSkeleton({ sort, onSort }: SortProps): ReactNode {
  return (
    <Table>
      <UserHead sort={sort} onSort={onSort} />
      <Skeleton>
        {PENDING_USERS.map((row, index) => (
          <TableRowSkeleton key={index}>
            {COLUMNS.map((key) => <Cell key={key} flex={FLEX[key]}>{userCellSkeleton(key, row)}</Cell>)}
          </TableRowSkeleton>
        ))}
      </Skeleton>
    </Table>
  );
}

function UserCards({ users, now }: Pick<ListProps, 'users' | 'now'>): ReactNode {
  return (
    <Rows>
      {users.map((user) => (
        <Item key={user.id} title={userName(user)} subtitle={user.name === null ? undefined : (user.email ?? undefined)} detail={`${USER_STATE_WORD[userState(user)]}${user.operator ? ' · Operator' : ''}`}
          leading={<UserMark name={userName(user)} picture={user.picture} size={AVATAR_SIZE.list} />} value={agoWords(timeOf(user.lastLoginAt), now)} href={userHref(user)} chevron={false} />
      ))}
    </Rows>
  );
}

function UserCardsSkeleton(): ReactNode {
  return (
    <RowsSkeleton rows={PENDING_USERS.length} title={CARD_PENDING.title} subtitle={CARD_PENDING.subtitle} detail={CARD_PENDING.detail} value={CARD_PENDING.value}
      leading={<SkeletonBlock width={AVATAR_SIZE.list} height={AVATAR_SIZE.list} radius={AVATAR_SIZE.list / 2} />} />
  );
}

function UsersFilters({ filters, onChange }: { filters: UserFilters; onChange: (filters: UserFilters) => void }): ReactNode {
  return (
    <Controls>
      <SearchBox value={filters.query} placeholder="Search names or emails" onChange={(query) => { onChange({ ...filters, query }); }} />
      <FilterMenu name="Status" value={filters.status} options={STATUS_OPTIONS} same={(a, b) => a === b} onChange={(status) => { onChange({ ...filters, status }); }} />
    </Controls>
  );
}

function UsersRows({ users, filters, sort, onSort, now, actions }: SortProps & { users: UserRow[] | undefined; filters: UserFilters; now: number; actions: UserActions }): ReactNode {
  const narrow = useIsNarrow();
  if (users === undefined) return narrow ? <UserCardsSkeleton /> : <UserTableSkeleton sort={sort} onSort={onSort} />;
  const shown = sortRows(filterUsers(users, filters), sort, userSortValue, userTie);
  return (
    <>
      {shown.length === 0 ? <NoMatch text="Nobody matches these filters." /> : null}
      {narrow ? <UserCards users={shown} now={now} /> : <UserTable users={shown} sort={sort} onSort={onSort} now={now} actions={actions} />}
    </>
  );
}

function UsersList({ users, now }: { users: UserRow[] | undefined; now: number }): ReactNode {
  const actions = useUserActions();
  const [filters, setFilters] = useState<UserFilters>(NO_USER_FILTERS);
  const [sort, setSort] = useState<SortState<UserSortKey>>({ key: 'status', dir: USER_SORT_START.status });
  const onSort = (key: UserSortKey): void => { setSort(nextSort(sort, key, USER_SORT_START)); };
  return (
    <>
      <UsersFilters filters={filters} onChange={setFilters} />
      <Column>
        <UsersRows users={users} filters={filters} sort={sort} onSort={onSort} now={now} actions={actions} />
        {actions.error === null || actions.blocking !== null ? null : <Text size="xs" color="danger">{actions.error}</Text>}
      </Column>
      <BlockDialog actions={actions} />
    </>
  );
}

function subtitleOf(users: UserRow[] | undefined, waiting: number): string {
  if (users === undefined) return 'Everyone who signed in to Metro.';
  return waiting === 0 ? `${String(users.length)} people.` : `${String(users.length)} people, ${String(waiting)} waiting for you.`;
}

function UsersPage({ data, error, refetch }: UsersRead): ReactNode {
  useDocumentTitle('Users');
  const now = useNow(60_000);
  const counts = userCounts(data ?? [], now);
  const known = data !== undefined;
  return (
    <Column gap={28}>
      <AdminHeader tab="users" title="Users" subtitle={subtitleOf(data, counts.waiting)} />
      <Stats stats={[
        { label: 'Users', value: known ? counts.total : null },
        { label: 'Waiting', value: known ? counts.waiting : null, dot: 'white' },
        { label: 'Signed in this week', value: known ? counts.week : null },
        { label: 'Blocked', value: known ? counts.blocked : null, dot: 'danger' },
      ]} />
      {error !== null ? <ErrorState title="Could not list the users" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /> : null}
      {error === null || known ? <UsersList users={data} now={now} /> : null}
    </Column>
  );
}

export function AdminUsers(): ReactNode {
  const { data, error, refetch } = useAdminUsers();
  return <UsersPage data={data} error={error} refetch={refetch} />;
}

export function AdminUsersSkeleton(): ReactNode {
  return <UsersPage {...NOT_READ} />;
}
