import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ToolCall } from '@metro-labs/client/api/claude';
import { fetchSessionToolCall } from '@metro-labs/client/api/agent-sessions';
import { HttpError } from '@metro-labs/client/api/client';
import { ADMINS_ONLY, NOT_SAVED, useAgentSessions, type SessionSource } from '../../lib/session-source.js';
import { orgKey, queryError } from '../../lib/queries.js';
import { shapeColor } from '../../lib/theme.js';
import { ErrorState } from '../ui/ErrorState.js';
import { LogBlock, LogBlockSkeleton } from '../ui/LogBlock.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';

const WAIT_MS = 3000;
const PENDING = { name: 112, badge: 26, result: 46, input: [8, 270, 190, 8], output: ['100%', '40%'] } as const;

function CallFrame({ name, badge, children }: { name: ReactNode; badge: ReactNode; children: ReactNode }): ReactNode {
  return <Column gap={12}>
    <Row gap={8} wrap>{name}{badge}</Row>
    {children}
  </Column>;
}

function Part({ label, children }: { label: ReactNode; children: ReactNode }): ReactNode {
  return <Column gap={6}>{label}{children}</Column>;
}

function InputLabel(): ReactNode {
  return <Text size="md" color="secondary">Input</Text>;
}

function CallBody({ call }: { call: ToolCall }): ReactNode {
  const badge = call.result === null ? <Badge label="No result yet" /> : <Badge label={call.isError ? 'Error' : 'Done'} color={call.isError ? 'danger' : undefined} />;
  return <CallFrame name={<Text size="sm" selectable>{call.name}</Text>} badge={badge}>
    <Part label={<InputLabel />}><LogBlock text={call.input} maxHeight={240} /></Part>
    {call.result !== null && <Part label={<Text size="md" color={call.isError ? 'danger' : 'secondary'}>{call.isError ? 'Error returned' : 'Result'}</Text>}>
      <LogBlock text={call.result === '' ? '(empty)' : call.result} maxHeight={320} /></Part>}
  </CallFrame>;
}

function BadgeSkeleton(): ReactNode {
  const palette = useKitPalette();
  return <Badge label="" background={shapeColor(palette)}><SkeletonText size="3xs" fontWeight="semibold" width={PENDING.badge} /></Badge>;
}

function CallSkeleton(): ReactNode {
  return <Skeleton>
    <CallFrame name={<SkeletonText size="sm" width={PENDING.name} />} badge={<BadgeSkeleton />}>
      <Part label={<InputLabel />}><LogBlockSkeleton lines={PENDING.input} /></Part>
      <Part label={<SkeletonText size="md" width={PENDING.result} />}><LogBlockSkeleton lines={PENDING.output} /></Part>
    </CallFrame>
  </Skeleton>;
}

const missingAsNull = (err: unknown): null => {
  if (err instanceof HttpError && err.status === 404) return null;
  throw err;
};

const CLOSED: Partial<Record<SessionSource, string>> = { admins: ADMINS_ONLY, off: NOT_SAVED };

const waiting = (call: ToolCall | null | undefined): boolean => call !== undefined && call !== null && call.result === null;

function useToolCall(agent: string | null, source: SessionSource, session: string, toolUse: string): UseQueryResult<ToolCall | null> {
  return useQuery({
    queryKey: orgKey('session-tool-call', agent ?? 'none', session, toolUse),
    queryFn: () => fetchSessionToolCall(agent ?? '', session, toolUse).catch(missingAsNull),
    enabled: source === 'metro',
    refetchInterval: (state) => (waiting(state.state.data) ? WAIT_MS : false),
  });
}

export function ToolCallDetails({ session, toolUse }: { session: string; toolUse: string }): ReactNode {
  const { agent, query: list, source } = useAgentSessions();
  const query = useToolCall(agent, source, session, toolUse);
  const closed = CLOSED[source];
  if (source === 'none') return null;
  if (closed !== undefined) return <Text size="md" color="secondary">{closed}</Text>;
  if (source === 'failed') return <ErrorState title="Could not load this tool call" text={queryError(list.error, 'Metro did not answer.')} onRetry={() => list.refetch()} />;
  if (query.isPending) return <CallSkeleton />;
  if (query.isError) return <ErrorState title="Could not load this tool call" text={query.error.message} onRetry={() => query.refetch()} />;
  if (query.data === null) return <Text size="md" color="secondary">This call is not in the session's transcript any more.</Text>;
  return <CallBody call={query.data} />;
}
