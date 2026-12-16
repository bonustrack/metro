import { Fragment, type ReactNode, useContext } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ChatPart } from '@metro-labs/core/chat';
import { Icon } from '../Icon.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { AgentReply, CARD_LEAD, PARTS_GAP, type AgentFace } from './ChatMessages.js';
import { ChatFileContext } from './ChatFiles.js';
import { DockFrame } from './Composer.js';
import { ToolRowSkeleton } from './ChatParts.js';
import { useSteps, type StepsRead } from './WorkerPath.js';
import type { WorkerStopState } from '../../lib/chat-live.js';
import { useBoxStatus } from '../../lib/chat-queries.js';
import { stopsAllWorkers, WORKER_WORDS, type ChatWorker } from '../../lib/chat-workers.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';

function WorkerFace(): ReactNode {
  const palette = useKitPalette();
  return (
    <Column width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row} align="center" justify="center" background={palette.border}>
      <Icon name="agents" size={ICON_SIZE.sm} color={palette.link} />
    </Column>
  );
}

const PENDING_STEPS = [
  { tool: 36, summary: '100%' },
  { tool: 44, summary: 152 },
  { tool: 32, summary: '100%' },
] as const;

const TASK_TOO_LONG = 'The task is too long to show here.';

const noAnswer = (): Promise<void> => Promise.reject(new Error('A worker asks nothing here.'));

function StepsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Column gap={PARTS_GAP} padding={{ top: CARD_LEAD }}>
        {PENDING_STEPS.map((step) => <ToolRowSkeleton key={step.tool} tool={step.tool} summary={step.summary} />)}
      </Column>
    </Skeleton>
  );
}

function outcomeWords(worker: ChatWorker): string | null {
  if (worker.state === 'working') return null;
  if (worker.result === null) return 'It stopped before it finished.';
  return worker.result.trim() === '' ? 'It finished without a report.' : null;
}

function reportParts(worker: ChatWorker, steps: readonly ChatPart[]): ChatPart[] {
  const report = worker.state === 'working' ? '' : (worker.result ?? '').trim();
  const last = steps.at(-1);
  return report === '' || (last?.type === 'text' && last.text.trim() === report) ? [] : [{ type: 'text', text: report }];
}

function stepsNote(worker: ChatWorker, read: StepsRead, steps: readonly ChatPart[]): ReactNode {
  if (read.pending) return <StepsSkeleton />;
  const lines = [steps.length === 0 && worker.state === 'working' ? worker.progress : null, outcomeWords(worker), read.error === null ? null : `Its steps could not be read. ${queryError(read.error, 'Metro did not answer.')}`];
  const shown = lines.filter((line): line is string => line !== null && line !== '');
  return shown.length === 0 ? undefined : <Text size="lg" color="secondary">{shown.join(' ')}</Text>;
}

function WorkerReply({ worker }: { worker: ChatWorker }): ReactNode {
  const read = useSteps(worker);
  const working = worker.state === 'working';
  const steps = read.parts ?? [];
  const label = [WORKER_WORDS[worker.state], working ? '' : worker.progress].filter((piece) => piece !== '').join(' · ');
  const face: AgentFace = { name: worker.title, seed: worker.id, avatar: null };
  return (
    <AgentReply agent={face} face={<WorkerFace />} label={label} since={worker.since} parts={[...steps, ...reportParts(worker, steps)]} live={working} settled={!working} state={null} error={null}
      note={stepsNote(worker, read, steps)} onAnswer={noAnswer} openRuns />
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
        <Row justify="center" width="100%">
          <Button color="secondary" size="lg" label={stopLabel(all)} loading={busy} disabled={busy} onPress={() => { stop.ask(worker.id, all); }} />
        </Row>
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

interface WorkerViewProps {
  chat: string;
  worker: ChatWorker | undefined;
  agent: AgentFace;
  parent: ChatWorker | null;
}

const giverOf = (agent: AgentFace, parent: ChatWorker | null): AgentFace => (parent === null ? agent : { name: parent.title, seed: parent.id, avatar: null });

export function WorkerView({ chat, worker, agent, parent }: WorkerViewProps): ReactNode {
  if (worker === undefined)
    return <StateBlock icon="agents" title="This worker is not here" text="It may belong to a reply that was not saved." action={{ label: 'Back to the chat', onPress: () => { go({ kind: 'chat', id: chat }); } }} />;
  const task: ChatPart[] = worker.task === null ? [] : [{ type: 'text', text: worker.task }];
  return (
    <Fragment>
      <AgentReply agent={giverOf(agent, parent)} face={parent === null ? undefined : <WorkerFace />} at={parent === null ? worker.at : undefined} label="gave this task" parts={task} live={false} settled state={null} error={null}
        note={worker.task === null ? <Text size="lg" color="secondary">{TASK_TOO_LONG}</Text> : undefined} onAnswer={noAnswer} />
      <WorkerReply worker={worker} />
    </Fragment>
  );
}
