import { type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { MemoryNote } from '@metro-labs/client/api/agent-memory';
import { NotFoundError } from '@metro-labs/client/api/client';
import type { MemoryDay, MemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { UsageDays } from '@metro-labs/client/api/skill-usage';
import { CallChart, CallChartSkeleton, type ChartUnits } from '../activity/CallChart.js';
import { CallTiles } from '../activity/CallTiles.js';
import { noteTitle } from '../memory-tree.js';
import { Dimmed, UsageTitle } from '../skills/UsageParts.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { Skeleton } from '../ui/Skeleton.js';
import type { HrefOf } from './MemoryFolders.js';
import { folderOf } from '../../lib/agent-memory.js';
import { countWords } from '../../lib/call-stats.js';
import {
  everRead,
  mostRead,
  namedReads,
  NONE_QUIET,
  noActivityWords,
  noReadsWords,
  noWritesWords,
  QUIET_NOTE,
  quietGroups,
  quietLine,
  readDays,
  readRangeWords,
  readsWords,
  READS_NOTE,
  usageTiles,
  writesWords,
  type NamedReads,
} from '../../lib/memory-usage.js';
import { useIsNarrow } from '../../lib/media.js';
import { queryError } from '../../lib/queries.js';
import { DAY_BUCKET_MS, dayTimes, daysWords } from '../../lib/skill-usage.js';
import { useSeriesColors } from '../../lib/theme.js';

const READ_UNITS: ChartUnits = { value: countWords, total: readsWords };
const WRITE_UNITS: ChartUnits = { value: countWords, total: writesWords };

interface DayChartProps {
  label: string;
  rows: MemoryDay[];
  values: number[];
  color: number;
  summary: string;
  units: ChartUnits;
}

const READS_LABEL = 'Reads per day';
const WRITES_LABEL = 'Writes per day';

function ChartPair({ first, second }: { first: ReactNode; second: ReactNode }): ReactNode {
  if (useIsNarrow())
    return (
      <Column gap={20}>
        {first}
        {second}
      </Column>
    );
  return (
    <Row gap={32} align="start">
      <Column weight={1} minWidth={0}>{first}</Column>
      <Column weight={1} minWidth={0}>{second}</Column>
    </Row>
  );
}

function ChartFrame({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <Column gap={8}>
      <Text size="xs" color="secondary">
        {label}
      </Text>
      {children}
    </Column>
  );
}

function DayChart({ label, rows, values, color, summary, units }: DayChartProps): ReactNode {
  const palette = useKitPalette();
  const colors = useSeriesColors();
  if (rows.length === 0) return null;
  return (
    <ChartFrame label={label}>
      <CallChart series={[{ key: label, label, url: null, color: colors[color] ?? palette.link, values, tip: false }]} times={dayTimes(rows)} bucketMs={DAY_BUCKET_MS} range="30d" summary={summary} units={units} />
    </ChartFrame>
  );
}

function ReadsNote(): ReactNode {
  return (
    <Text size="xs" color="secondary">
      {READS_NOTE}
    </Text>
  );
}

interface ReadsAndWritesProps {
  perDay: MemoryDay[];
  reads: number;
  writes: number;
  days: UsageDays;
  noReads: string;
}

export function ReadsAndWrites({ perDay, reads, writes, days, noReads }: ReadsAndWritesProps): ReactNode {
  const readRows = readDays(perDay);
  const readsPart =
    reads === 0 ? (
      <Text size="md" color="secondary">
        {noReads}
      </Text>
    ) : (
      <DayChart label={READS_LABEL} rows={readRows} values={readRows.map((row) => row.reads)} color={0} summary={`${readsWords(reads)} ${readRangeWords(days)}`} units={READ_UNITS} />
    );
  const writesPart =
    writes === 0 ? (
      <Text size="md" color="secondary">
        {noWritesWords(days)}
      </Text>
    ) : (
      <DayChart label={WRITES_LABEL} rows={perDay} values={perDay.map((row) => row.writes)} color={1} summary={`${writesWords(writes)} ${daysWords(days)}`} units={WRITE_UNITS} />
    );
  return (
    <>
      <ChartPair first={readsPart} second={writesPart} />
      {reads === 0 ? null : <ReadsNote />}
    </>
  );
}

export function ReadsAndWritesSkeleton(): ReactNode {
  const pending = (label: string): ReactNode => (
    <ChartFrame label={label}>
      <Skeleton>
        <CallChartSkeleton />
      </Skeleton>
    </ChartFrame>
  );
  return (
    <>
      <ChartPair first={pending(READS_LABEL)} second={pending(WRITES_LABEL)} />
      <ReadsNote />
    </>
  );
}

function Activity({ usage, server }: { usage: MemoryActivity; server: boolean }): ReactNode {
  if (usage.reads === 0 && usage.writes === 0)
    return (
      <Text size="md" color="secondary">
        {noActivityWords(usage, server)}
      </Text>
    );
  return (
    <Column gap={20}>
      <CallTiles tiles={usageTiles(usage)} />
      <ReadsAndWrites perDay={usage.perDay} reads={usage.reads} writes={usage.writes} days={usage.days} noReads={noReadsWords(usage, server)} />
    </Column>
  );
}

const placeLine = (note: NamedReads, line: string): string => [folderOf(note.path), line].filter((part) => part !== '').join(' · ');

function MostRead({ rows, hrefOf }: { rows: readonly NamedReads[]; hrefOf: HrefOf }): ReactNode {
  return (
    <Group label="Most read">
      {rows.map((note) => (
        <Item key={note.id} title={noteTitle(note.path)} subtitle={placeLine(note, quietLine(note))} value={readsWords(note.reads)} href={hrefOf(note.path)} />
      ))}
    </Group>
  );
}

function Quiet({ usage, notes, hrefOf }: { usage: MemoryActivity; notes: readonly NamedReads[]; hrefOf: HrefOf }): ReactNode {
  if (!everRead(usage)) return null;
  const groups = quietGroups(notes);
  if (groups.length === 0)
    return (
      <Group label="Not read" note={QUIET_NOTE}>
        <Text size="md" color="secondary">
          {NONE_QUIET}
        </Text>
      </Group>
    );
  return groups.map((group, at) => (
    <Group key={group.step} label={group.label} note={at === groups.length - 1 ? QUIET_NOTE : undefined}>
      {group.notes.map((note) => (
        <Item key={note.id} title={noteTitle(note.path)} subtitle={placeLine(note, quietLine(note))} href={hrefOf(note.path)} />
      ))}
    </Group>
  ));
}

interface MemoryUsageProps {
  query: UseQueryResult<MemoryActivity>;
  notes: readonly MemoryNote[];
  server: boolean;
  days: UsageDays;
  onDays: (days: UsageDays) => void;
  hrefOf: HrefOf;
}

export function MemoryUsageSection({ query, notes, server, days, onDays, hrefOf }: MemoryUsageProps): ReactNode {
  const usage = query.data;
  if (usage === undefined && query.error instanceof NotFoundError) return null;
  const named = usage === undefined ? [] : namedReads(usage, notes);
  const top = mostRead(named);
  return (
    <>
      <Column gap={16}>
        <UsageTitle label="Reads and writes" days={days} onDays={onDays} />
        {usage === undefined ? (
          <ErrorState title="Could not load how the memory is used" text={queryError(query.error, 'Metro did not answer.')} onRetry={query.refetch} />
        ) : (
          <Dimmed dim={query.isPlaceholderData}>
            <Activity usage={usage} server={server} />
          </Dimmed>
        )}
      </Column>
      {top.length === 0 ? null : (
        <Dimmed dim={query.isPlaceholderData}>
          <MostRead rows={top} hrefOf={hrefOf} />
        </Dimmed>
      )}
      {usage === undefined ? null : <Quiet usage={usage} notes={named} hrefOf={hrefOf} />}
    </>
  );
}
