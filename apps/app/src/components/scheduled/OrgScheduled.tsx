import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { useQueries, type UseQueryOptions, type UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { boxesOf, serverLabel, type BoxServer, type ServerStatus } from '@metro-labs/client/api/servers';
import { fetchSchedules, type Schedules } from '@metro-labs/client/api/schedules';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { Controls, FilterMenu, SearchBox, type FilterOption } from '../admin/Table.js';
import { TabRoot } from '../shell/TabRoot.js';
import { RoundButton } from '../ui/RoundButton.js';
import { TextLink } from '../TextLink.js';
import { MEMORY_JOB } from '../tools/Routines.js';
import { ErrorState } from '../ui/ErrorState.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { RoutineCards, RoutineCardsSkeleton, RoutineTable, RoutineTableSkeleton, type RoutineSortProps } from './RoutineTable.js';
import { nextSort, type SortState } from '../../lib/admin-table.js';
import { logError } from '../../lib/log.js';
import { useIsNarrow } from '../../lib/media.js';
import { KEPT_NOTE, withKept } from '../../lib/metro-routines.js';
import { go } from '../../lib/nav.js';
import {
  DEFAULT_SORT,
  NO_ROUTINE_FILTERS,
  ROUTINE_SORT_START,
  STATUS_WORD,
  filterNotes,
  filterRoutines,
  orderRoutines,
  routineBoard,
  summaryParts,
  type BoxRead,
  type OrgRoutine,
  type RoutineFilters,
  type RoutineSortKey,
  type ServerNote,
  type StatusFilter,
} from '../../lib/org-routines.js';
import { queryError, useServersQuery, useServerStatuses } from '../../lib/queries.js';
import { useRoutinesQuery } from '../../lib/routine-queries.js';
import { SHRINK } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useNow } from '../../lib/use-now.js';

const TICK_MS = 15_000;
const SUMMARY_PENDING = 190;
const STATUS_OPTIONS: FilterOption<StatusFilter>[] = [
  { label: 'All', value: 'all' },
  { label: STATUS_WORD.active, value: 'active' },
  { label: STATUS_WORD.failed, value: 'failed' },
  { label: STATUS_WORD.paused, value: 'paused' },
  { label: STATUS_WORD.idle, value: 'idle' },
];

const schedulesOptions = (base: string, enabled: boolean): UseQueryOptions<Schedules, Error, Schedules, string[]> => ({
  queryKey: ['schedules', base],
  queryFn: () => fetchSchedules(base),
  enabled,
  staleTime: 15_000,
  retry: false,
});

function stateOf(status: UseQueryResult<ServerStatus> | undefined): ServerStatus['state'] | null {
  if (status === undefined) return null;
  if (status.data !== undefined) return status.data.state;
  return status.error === null ? null : 'offline';
}

function errorOf(read: UseQueryResult<Schedules> | undefined): string | null {
  if (read === undefined || read.data !== undefined || read.error === null) return null;
  return queryError(read.error, 'The agent did not answer.');
}

const addRoutine = (): void => {
  go({ kind: 'org-routine-new' });
};

function useBoxReads(boxes: BoxServer[]): { reads: BoxRead[]; retry: (agentId: string) => void } {
  const statuses = useServerStatuses(boxes.map((box) => box.host));
  const queries = useQueries({ queries: boxes.map((box, at) => schedulesOptions(baseFromSegment(box.host), statuses[at]?.data?.state === 'live')) });
  const reads = boxes.map((server, at): BoxRead => ({ server, state: stateOf(statuses[at]), jobs: queries[at]?.data?.jobs ?? null, error: errorOf(queries[at]) }));
  const retry = (agentId: string): void => {
    const read = queries[boxes.findIndex((box) => box.id === agentId)];
    if (read !== undefined) read.refetch().catch(logError('routines'));
  };
  return { reads, retry };
}

function useRevealed(key: string, ready: boolean): boolean {
  const [revealed, setRevealed] = useState<string | null>(null);
  useEffect(() => {
    if (ready) setRevealed(key);
  }, [key, ready]);
  return ready || revealed === key;
}

function SummaryLine({ rows }: { rows: OrgRoutine[] }): ReactNode {
  const parts = summaryParts(rows);
  return (
    <Text size="xs" color="secondary" accessibilityLabel={parts.map((part) => part.text).join(', ')}>
      {parts.map((part, at) => (
        <Fragment key={part.text}>
          {at === 0 ? null : ' · '}
          {part.danger ? <Text size="xs" color="danger">{part.text}</Text> : part.text}
        </Fragment>
      ))}
    </Text>
  );
}

function FiltersBar({ boxes, filters, onChange }: { boxes: BoxServer[]; filters: RoutineFilters; onChange: (filters: RoutineFilters) => void }): ReactNode {
  const agents: FilterOption<string | null>[] = [{ label: 'All', value: null }, ...boxes.map((box) => ({ label: serverLabel(box), value: box.id }))];
  return (
    <Controls>
      <SearchBox value={filters.query} placeholder="Search routines or agents" onChange={(query) => { onChange({ ...filters, query }); }} />
      <FilterMenu name="Status" value={filters.status} options={STATUS_OPTIONS} same={(a, b) => a === b} onChange={(status) => { onChange({ ...filters, status }); }} />
      <FilterMenu name="Agent" value={filters.agent} options={agents} same={(a, b) => a === b} onChange={(agent) => { onChange({ ...filters, agent }); }} />
    </Controls>
  );
}

function Notes({ notes, onRetry }: { notes: ServerNote[]; onRetry: (agentId: string) => void }): ReactNode {
  if (notes.length === 0) return null;
  return (
    <Column gap={8}>
      {notes.map((note) => (
        <Row key={note.agentId} gap={8} wrap align="center">
          <Text size="xs" color={note.kind === 'failed' ? 'danger' : 'secondary'} style={SHRINK}>
            {note.text}
          </Text>
          {note.kind === 'failed' ? <TextLink size="xs" onPress={() => { onRetry(note.agentId); }}>Retry</TextLink> : null}
        </Row>
      ))}
    </Column>
  );
}

function Frame({ summary, filters, children }: { summary: ReactNode; filters: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Column gap={20}>
      <Column gap={14}>
        {summary}
        {filters}
      </Column>
      {children}
    </Column>
  );
}

function RoutineList({ rows, now, sort, onSort }: RoutineSortProps & { rows: OrgRoutine[] | null; now: number }): ReactNode {
  const narrow = useIsNarrow();
  if (rows === null) return narrow ? <RoutineCardsSkeleton /> : <RoutineTableSkeleton sort={sort} onSort={onSort} />;
  return narrow ? <RoutineCards rows={rows} now={now} /> : <RoutineTable rows={rows} now={now} sort={sort} onSort={onSort} />;
}

function NoRoutine({ notes, onRetry }: { notes: ServerNote[]; onRetry: (agentId: string) => void }): ReactNode {
  if (notes.length > 0) return <Notes notes={notes} onRetry={onRetry} />;
  return <StateBlock icon="clock" title="No routine yet" text="Add one here, or ask an agent in a chat to add one." action={{ label: 'New routine', primary: true, onPress: addRoutine }} />;
}

function Routines({ boxes, listed }: { boxes: BoxServer[]; listed: boolean }): ReactNode {
  const now = useNow(TICK_MS);
  const boxReads = useBoxReads(boxes);
  const kept = useRoutinesQuery();
  const retry = (agentId: string): void => {
    if (agentId === KEPT_NOTE) kept.refetch().catch(logError('routines'));
    else boxReads.retry(agentId);
  };
  const [chosen, setFilters] = useState<RoutineFilters>(NO_ROUTINE_FILTERS);
  const [sort, setSort] = useState<SortState<RoutineSortKey>>(DEFAULT_SORT);
  const onSort = (key: RoutineSortKey): void => { setSort(nextSort(sort, key, ROUTINE_SORT_START)); };
  const board = withKept(routineBoard(boxReads.reads, MEMORY_JOB), { routines: kept.data, error: kept.error === null ? null : queryError(kept.error, 'metro.box did not answer.') }, boxes);
  const revealed = useRevealed(boxes.map((box) => box.id).join(), listed && !board.pending);
  const filters: RoutineFilters = { ...chosen, agent: boxes.some((box) => box.id === chosen.agent) ? chosen.agent : null };
  const bar = <FiltersBar boxes={boxes} filters={filters} onChange={setFilters} />;
  if (!revealed)
    return (
      <Frame summary={<SkeletonText size="xs" width={SUMMARY_PENDING} />} filters={bar}>
        <RoutineList rows={null} now={now} sort={sort} onSort={onSort} />
      </Frame>
    );
  if (board.rows.length === 0) return <NoRoutine notes={board.notes} onRetry={retry} />;
  return (
    <Frame summary={<SummaryLine rows={board.rows} />} filters={bar}>
      <RoutineList rows={orderRoutines(filterRoutines(board.rows, filters), sort)} now={now} sort={sort} onSort={onSort} />
      <Notes notes={filterNotes(board.notes, filters.agent)} onRetry={retry} />
    </Frame>
  );
}

function Body(): ReactNode {
  const servers = useServersQuery();
  if (servers.data === undefined && servers.error !== null)
    return <ErrorState title="Could not load the agents" text={queryError(servers.error, 'metro.box did not answer.')} onRetry={servers.refetch} />;
  const boxes = servers.data === undefined ? null : boxesOf(servers.data);
  if (boxes !== null && boxes.length === 0)
    return <StateBlock icon="clock" title="No routine yet" text="Routines run on an agent's server. Add an agent with a server, then ask it in a chat." />;
  return <Routines boxes={boxes ?? []} listed={boxes !== null} />;
}

export function OrgScheduled(): ReactNode {
  useDocumentTitle('Scheduled');
  return (
    <TabRoot title="Scheduled" action={<RoundButton label="New routine" icon="plus" onPress={addRoutine} />}>
      <Body />
    </TabRoot>
  );
}
