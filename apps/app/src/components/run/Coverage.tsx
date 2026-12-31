import type { ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';

const COVERAGE = [
  ['Current work', 'Main session state, tasks and tool names, as the SDK reports them. Workers can keep running while the main session is idle.'],
  ['Recent activity', 'Up to 30 tasks, 20 tools and 40 SDK events. Kept in memory only: a restart clears them.'],
  ['Links', 'Events link by task or tool call within a session.'],
  ['Not available', 'Prompts, full tool input and output, cost, context use, worker history and reasoning. The model shown is the one picked in Model settings, not what each worker used.'],
  ['Access and freshness', 'Only your organization can read these events. Old or disconnected data is marked, with timers stopped.'],
] as const;

export function RunCoverage(): ReactNode {
  return <Column gap={18}>{COVERAGE.map(([title, text]) => <Column key={title} gap={5}>
    <Text fontWeight="semibold">{title}</Text><Text size="sm" color="secondary">{text}</Text>
  </Column>)}</Column>;
}
