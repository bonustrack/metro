import { type ReactNode } from 'react';
import { Rows } from './Group.js';
import { ItemSkeleton, type ItemSkeletonProps } from './Item.js';
import { Skeleton } from './Skeleton.js';

const TITLE_SPREAD = [1, 0.72, 0.86, 0.6, 0.94, 0.78];
const LINE_SPREAD = [0.82, 1, 0.68, 0.9, 0.74, 0.96];
const VALUE_SPREAD = [1, 0.8, 0.9, 0.7, 0.85, 0.75];

interface RowsSkeletonProps extends Pick<ItemSkeletonProps, 'leading' | 'trailing' | 'chevron'> {
  rows?: number;
  title?: number;
  subtitle?: number;
  detail?: number;
  value?: number;
}

function spread(base: number | undefined, factors: readonly number[], index: number): number | undefined {
  return base === undefined ? undefined : Math.round(base * (factors[index % factors.length] ?? 1));
}

export function RowsSkeleton({ rows = 3, title = 160, subtitle, detail, value, leading, trailing, chevron }: RowsSkeletonProps): ReactNode {
  const items = Array.from({ length: rows }, (_, index) => (
    <ItemSkeleton key={index} title={spread(title, TITLE_SPREAD, index) ?? title} subtitle={spread(subtitle, LINE_SPREAD, index)} detail={spread(detail, LINE_SPREAD, index + 2)}
      value={spread(value, VALUE_SPREAD, index)} leading={leading} trailing={trailing} chevron={chevron} />
  ));
  return (
    <Skeleton>
      <Rows>{items}</Rows>
    </Skeleton>
  );
}
