import { type ReactNode } from 'react';
import { Text } from '@stage-labs/kit/react-native/text';
import { AgentAvatar } from '../AgentAvatar.js';
import { DotWord, DotWordSkeleton, type DotColor } from '../admin/Marks.js';
import { IdentityFrame, NoMatch, SortTable, SortTableSkeleton, Table, TwoLines, TwoLinesSkeleton } from '../admin/Table.js';
import { Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { SkeletonBlock } from '../ui/Skeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import type { SortState } from '../../lib/admin-table.js';
import { STATUS_WORD, cardLine, lastRunWords, nextRunWords, type OrgRoutine, type RoutineColumn, type RoutineSortKey, type RoutineStatus } from '../../lib/org-routines.js';
import { SHRINK } from '../../lib/style.js';

const COLUMNS: RoutineColumn[] = ['routine', 'agent', 'last', 'next', 'status'];
const FLEX: Record<RoutineColumn, number> = { routine: 2.4, agent: 1.5, last: 1.2, next: 1.2, status: 1.2 };
const LABEL: Record<RoutineColumn, string> = { routine: 'Routine', agent: 'Agent', last: 'Last run', next: 'Next run', status: 'Status' };
const STATUS_DOT: Record<RoutineStatus, DotColor> = { failed: 'danger', active: 'success', paused: 'grey', idle: 'grey' };
const PENDING_ROWS = [
  { title: 132, schedule: 118, agent: 44, last: 52, next: 44, status: 40 },
  { title: 96, schedule: 140, agent: 60, last: 60, next: 52, status: 40 },
  { title: 150, schedule: 96, agent: 38, last: 46, next: 44, status: 84 },
  { title: 112, schedule: 124, agent: 52, last: 52, next: 60, status: 40 },
] as const;
const CARD_PENDING = { title: 132, subtitle: 220, status: 40 } as const;
const NO_MATCH = 'No routine matches these filters.';

type PendingRoutine = (typeof PENDING_ROWS)[number];

export interface RoutineSortProps {
  sort: SortState<RoutineSortKey>;
  onSort: (key: RoutineSortKey) => void;
}

function StatusMark({ status }: { status: RoutineStatus }): ReactNode {
  return <DotWord color={STATUS_DOT[status]} word={STATUS_WORD[status]} danger={status === 'failed'} />;
}

function AgentCell({ row }: { row: OrgRoutine }): ReactNode {
  return (
    <IdentityFrame mark={<AgentAvatar seed={row.agentSeed} src={row.agentAvatar} size={AVATAR_SIZE.row} />}>
      <TwoLines top={row.agentName} />
    </IdentityFrame>
  );
}

function cellOf(key: RoutineColumn, row: OrgRoutine, now: number): ReactNode {
  if (key === 'routine') return <TwoLines top={<Text size="md" numberOfLines={1} style={SHRINK}>{row.title}</Text>} bottom={row.schedule} />;
  if (key === 'agent') return <AgentCell row={row} />;
  if (key === 'status') return <StatusMark status={row.status} />;
  const words = key === 'last' ? lastRunWords(row, now) : nextRunWords(row, now);
  return <TwoLines top={words.text} topTone={words.tone} />;
}

function cellSkeleton(key: RoutineColumn, row: PendingRoutine): ReactNode {
  if (key === 'routine') return <TwoLinesSkeleton topSize="md" top={row.title} bottom={row.schedule} />;
  if (key === 'agent')
    return (
      <IdentityFrame mark={<SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />}>
        <TwoLinesSkeleton top={row.agent} />
      </IdentityFrame>
    );
  if (key === 'status') return <DotWordSkeleton width={row.status} />;
  return <TwoLinesSkeleton top={key === 'last' ? row.last : row.next} />;
}

export function RoutineTable({ rows, now, sort, onSort }: RoutineSortProps & { rows: OrgRoutine[]; now: number }): ReactNode {
  return <SortTable head={{ columns: COLUMNS, labels: LABEL, flex: FLEX, sort, onSort }} rows={rows} empty={rows.length === 0 ? <NoMatch text={NO_MATCH} /> : null}
    link={(row) => ({ key: row.key, href: row.href, label: `Open ${row.title}` })} cell={(key, row) => cellOf(key, row, now)} />;
}

export function RoutineTableSkeleton({ sort, onSort }: RoutineSortProps): ReactNode {
  return <SortTableSkeleton head={{ columns: COLUMNS, labels: LABEL, flex: FLEX, sort, onSort }} rows={PENDING_ROWS} cell={cellSkeleton} />;
}

export function RoutineCards({ rows, now }: { rows: OrgRoutine[]; now: number }): ReactNode {
  if (rows.length === 0)
    return (
      <Table>
        <NoMatch text={NO_MATCH} />
      </Table>
    );
  return (
    <Rows>
      {rows.map((row) => (
        <Item key={row.key} title={row.title} subtitle={cardLine(row, now)} href={row.href} chevron={false} trailing={<StatusMark status={row.status} />} />
      ))}
    </Rows>
  );
}

export function RoutineCardsSkeleton(): ReactNode {
  return <RowsSkeleton rows={PENDING_ROWS.length} title={CARD_PENDING.title} subtitle={CARD_PENDING.subtitle} trailing={<DotWordSkeleton width={CARD_PENDING.status} />} />;
}
