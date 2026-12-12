import { type ReactNode } from 'react';
import { STATS_RANGES, type StatsRange } from '@metro-labs/client/api/connector-stats';
import { Choice } from '../Choice.js';
import { GroupTitle } from '../ui/Group.js';
import { useIsNarrow } from '../../lib/media.js';

interface RangeTitleProps {
  label: string;
  range: StatsRange;
  onRange: (range: StatsRange) => void;
  disabled?: boolean;
}

export function RangeTitle({ label, range, onRange, disabled = false }: RangeTitleProps): ReactNode {
  const narrow = useIsNarrow();
  const choice = <Choice label="Time range" size="sm" value={range} options={STATS_RANGES} disabled={disabled} onChange={onRange} />;
  return (
    <>
      <GroupTitle label={label} action={narrow ? undefined : choice} />
      {narrow ? choice : null}
    </>
  );
}
