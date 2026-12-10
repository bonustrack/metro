import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';
import { READABLE_WIDTH } from './sizes.js';
import { plainText, type Segment } from '../../lib/rule-sentence.js';

const SUMMARY_TOP = 14;

function SummaryFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <Column width="100%" maxWidth={READABLE_WIDTH} margin={{ top: SUMMARY_TOP }}>
      {children}
    </Column>
  );
}

export function Summary({ segments }: { segments: readonly Segment[] }): ReactNode {
  const text = plainText(segments);
  if (text === '') return null;
  return (
    <SummaryFrame>
      <Text size="lg" color="secondary" accessibilityLabel={text}>
        {segments.map((segment, at) =>
          segment.value ? (
            <Text key={`${String(at)}:${segment.text}`} size="lg">
              {segment.text}
            </Text>
          ) : (
            segment.text
          ),
        )}
      </Text>
    </SummaryFrame>
  );
}

type SummarySkeletonProps = { width: readonly SkeletonWidth[]; sample?: never } | { sample: string; width?: never };

export function SummarySkeleton(props: SummarySkeletonProps): ReactNode {
  return <SummaryFrame>{props.sample === undefined ? <SkeletonText size="lg" width={props.width} /> : <SkeletonText size="lg" sample={props.sample} />}</SummaryFrame>;
}
