import { Fragment, type ReactNode, useContext } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatPart } from '@metro-labs/core/chat';
import { fetchWorkerParts } from '@metro-labs/client/api/chat-turns';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import { AVATAR_SIZE, CHAT_LINE, ICON_SIZE } from '../ui/sizes.js';
import type { AgentFace } from './ChatMessages.js';
import { LiveMark } from './ActivityDot.js';
import { ChatFileContext } from './ChatFiles.js';
import { DockFrame } from './Composer.js';
import { PartView, ToolRowSkeleton } from './ChatParts.js';
import type { WorkerStopState } from '../../lib/chat-live.js';
import { useBoxStatus } from '../../lib/chat-queries.js';
import { stepsAllowed, stopsAllWorkers, WORKER_WORDS, type ChatWorker } from '../../lib/chat-workers.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';

function WorkerFace(): ReactNode {
  const palette = useKitPalette();
  return (
    <Column width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row} align="center" justify="center" background={palette.border}>
      <Icon name="robot" size={ICON_SIZE.sm} color={palette.link} />
    </Column>
  );
}

const LINES_GAP = 2;

function Message({ face, name, note, children }: { face: ReactNode; name: string; note: string; children: ReactNode }): ReactNode {
  return (
    <Row align="start" gap={10}>
      {face}
      <Column weight={1} minWidth={0} gap={LINES_GAP}>
        <Row align="center" gap={8}>
          <Text size="sm" fontWeight="semibold" numberOfLines={1}>{name}</Text>
          <Text size="3xs" color="secondary">{note}</Text>
        </Row>
        {children}
      </Column>
    </Row>
  );
}

function Outcome({ worker }: { worker: ChatWorker }): ReactNode {
  const palette = useKitPalette();
  if (worker.state === 'working')
    return (
      <Row align="center" gap={8}>
        <LiveMark since={worker.since} />
        <Text size="sm" color="secondary">{worker.progress}</Text>
      </Row>
    );
  if (worker.result === null) return <Text size="md" color="secondary">It stopped before it finished.</Text>;
  if (worker.result.trim() === '') return <Text size="md" color="secondary">It finished without a report.</Text>;
  return <MarkdownBlock text={worker.result} size={FONT_SIZE.md} lineHeight={CHAT_LINE} color={worker.state === 'failed' ? palette.danger : palette.link} linkImages />;
}

function Fallback({ worker, error }: { worker: ChatWorker; error: Error | null }): ReactNode {
  return (
    <Fragment>
      <Outcome worker={worker} />
      {error === null ? null : <Text size="sm" color="secondary">{`Its steps could not be read. ${queryError(error, 'The agent did not answer.')}`}</Text>}
    </Fragment>
  );
}

const STEPS_POLL_MS = 3_000;
const PENDING_STEPS = [
  { tool: 36, summary: '100%' },
  { tool: 44, summary: 152 },
  { tool: 32, summary: '100%' },
] as const;

const noAnswer = (): Promise<void> => Promise.reject(new Error('A worker asks nothing here.'));

interface StepsRead {
  pending: boolean;
  parts: ChatPart[] | undefined;
  error: Error | null;
}

function useSteps(worker: ChatWorker): StepsRead {
  const { host, chat, ticket } = useContext(ChatFileContext);
  const status = useBoxStatus(host);
  const reachable = host !== null && worker.agent !== null;
  const allowed = reachable && stepsAllowed(status);
  const working = worker.state === 'working';
  const read = useQuery({
    queryKey: ['chat-worker', host, chat, worker.agent, working],
    queryFn: () => fetchWorkerParts(host ?? '', worker.agent ?? '', ticket),
    enabled: allowed,
    refetchInterval: working ? STEPS_POLL_MS : false,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const pending = reachable && (status === undefined || (allowed && read.data === undefined && read.error === null));
  return { pending, parts: read.data, error: read.error };
}

function StepsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Column gap={LINES_GAP}>
        {PENDING_STEPS.map((step) => <ToolRowSkeleton key={step.tool} tool={step.tool} summary={step.summary} />)}
      </Column>
    </Skeleton>
  );
}

function Steps({ worker }: { worker: ChatWorker }): ReactNode {
  const { pending, parts, error } = useSteps(worker);
  const working = worker.state === 'working';
  if (pending) return <StepsSkeleton />;
  if (parts === undefined || parts.length === 0) return <Fallback worker={worker} error={error} />;
  return (
    <Fragment>
      {parts.map((part, index) => <PartView key={`${part.type}-${String(index)}`} part={part} live={working} settled={!working} onAnswer={noAnswer} linkWorkers={false} />)}
      {working ? <Outcome worker={worker} /> : null}
    </Fragment>
  );
}

export interface WorkerStop {
  state: WorkerStopState | null;
  ask: (worker: string, all: boolean) => void;
}

function StopDock({ worker, stop, all }: { worker: ChatWorker; stop: WorkerStop; all: boolean }): ReactNode {
  const mine = stop.state?.worker === worker.id ? stop.state : null;
  const error = mine?.error ?? null;
  const busy = mine?.busy === true;
  return (
    <DockFrame>
      <Column gap={8} align="center">
        {error === null ? null : <Text size="sm" color="danger">{error}</Text>}
        <Button color="secondary" size="lg" label={stopLabel(all)} loading={busy} disabled={busy} onPress={() => { stop.ask(worker.id, all); }} />
      </Column>
    </DockFrame>
  );
}

export const stopLabel = (all: boolean): string => (all ? 'Stop all workers' : 'Stop this worker');

export function useStopsAll(): boolean | null {
  const { host } = useContext(ChatFileContext);
  const status = useBoxStatus(host);
  return status === undefined ? null : stopsAllWorkers(status);
}

export function WorkerDock({ worker, stop }: { worker: ChatWorker | undefined; stop: WorkerStop | null }): ReactNode {
  const all = useStopsAll();
  if (worker?.state !== 'working' || stop === null || all === null) return null;
  return <StopDock worker={worker} stop={stop} all={all} />;
}

export function WorkerView({ chat, worker, agent }: { chat: string; worker: ChatWorker | undefined; agent: AgentFace }): ReactNode {
  const palette = useKitPalette();
  if (worker === undefined)
    return <StateBlock icon="robot" title="This worker is not here" text="It may belong to a reply that was not saved." action={{ label: 'Back to the chat', onPress: () => { go({ kind: 'chat', id: chat }); } }} />;
  const state = [WORKER_WORDS[worker.state], worker.state === 'working' ? '' : worker.progress].filter((piece) => piece !== '').join(' · ');
  return (
    <Column gap={12}>
      <Message face={<AgentAvatar seed={agent.seed} src={agent.avatar} size={AVATAR_SIZE.row} />} name={agent.name} note="gave this task">
        {worker.task === null ? <Text size="md" color="secondary">The task is too long to show here.</Text> : <MarkdownBlock text={worker.task} size={FONT_SIZE.md} lineHeight={CHAT_LINE} color={palette.link} linkImages />}
      </Message>
      <Message face={<WorkerFace />} name={worker.title} note={state}>
        <Steps worker={worker} />
      </Message>
    </Column>
  );
}
