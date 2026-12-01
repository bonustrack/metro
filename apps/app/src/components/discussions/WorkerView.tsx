import { Fragment, type ReactNode, useContext } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { fetchWorkerParts } from '@metro-labs/client/api/chat-turns';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { Spinner } from '../Spinner.js';
import { SkeletonLine } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import type { AgentFace } from './ChatMessages.js';
import { ChatFileContext } from './ChatFiles.js';
import { PartView } from './ChatParts.js';
import { useBoxStatus } from '../../lib/chat-queries.js';
import { stepsAllowed, WORKER_WORDS, type ChatWorker, type WorkerState } from '../../lib/chat-workers.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';

export function WorkerMark({ state }: { state: WorkerState }): ReactNode {
  const palette = useKitPalette();
  if (state === 'working') return <Spinner color={palette.sub} />;
  if (state === 'done') return <Icon name="check" size={ICON_SIZE.sm} color={palette.sub} />;
  return <Icon name={state === 'failed' ? 'exclamationCircle' : 'close'} size={ICON_SIZE.sm} color={state === 'failed' ? palette.danger : palette.sub} />;
}

function WorkerFace(): ReactNode {
  const palette = useKitPalette();
  return (
    <Column width={AVATAR_SIZE.chat} height={AVATAR_SIZE.chat} radius={AVATAR_SIZE.chat} align="center" justify="center" background={palette.border}>
      <Icon name="robot" size={ICON_SIZE.md} color={palette.link} />
    </Column>
  );
}

function Message({ face, name, note, children }: { face: ReactNode; name: string; note: string; children: ReactNode }): ReactNode {
  return (
    <Row align="start" gap={12}>
      {face}
      <Column weight={1} minWidth={0} gap={8}>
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
        <Spinner color={palette.sub} />
        <Text size="sm" color="secondary">{worker.progress}</Text>
      </Row>
    );
  if (worker.result === null) return <Text size="md" color="secondary">It stopped before it finished.</Text>;
  if (worker.result.trim() === '') return <Text size="md" color="secondary">It finished without a report.</Text>;
  return <MarkdownBlock text={worker.result} color={worker.state === 'failed' ? palette.danger : palette.link} linkImages />;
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
const PLACEHOLDER_WIDTHS = [260, 200, 300];

const noAnswer = (): Promise<void> => Promise.reject(new Error('A worker asks nothing here.'));

function Steps({ worker }: { worker: ChatWorker }): ReactNode {
  const { host, chat, ticket } = useContext(ChatFileContext);
  const allowed = stepsAllowed(useBoxStatus(host)) && worker.agent !== null && host !== null;
  const working = worker.state === 'working';
  const read = useQuery({
    queryKey: ['chat-worker', host, chat, worker.agent, working],
    queryFn: () => fetchWorkerParts(host ?? '', worker.agent ?? '', ticket),
    enabled: allowed,
    refetchInterval: working ? STEPS_POLL_MS : false,
    placeholderData: keepPreviousData,
    retry: false,
  });
  if (allowed && read.data === undefined && read.error === null) return PLACEHOLDER_WIDTHS.map((width) => <SkeletonLine key={width} width={width} />);
  if (read.data === undefined || read.data.length === 0) return <Fallback worker={worker} error={read.error} />;
  return (
    <Fragment>
      {read.data.map((part, index) => <PartView key={`${part.type}-${String(index)}`} part={part} live={working} settled={!working} onAnswer={noAnswer} linkWorkers={false} />)}
      {working ? <Outcome worker={worker} /> : null}
    </Fragment>
  );
}

export function WorkerView({ chat, worker, agent }: { chat: string; worker: ChatWorker | undefined; agent: AgentFace }): ReactNode {
  const palette = useKitPalette();
  if (worker === undefined)
    return <StateBlock icon="robot" title="This worker is not here" text="It may belong to a reply that was not saved." action={{ label: 'Back to the chat', onPress: () => { go({ kind: 'chat', id: chat }); } }} />;
  const state = [WORKER_WORDS[worker.state], worker.state === 'working' ? '' : worker.progress].filter((piece) => piece !== '').join(' · ');
  return (
    <Column gap={28}>
      <Message face={<AgentAvatar seed={agent.seed} src={agent.avatar} size={AVATAR_SIZE.chat} />} name={agent.name} note="gave this task">
        {worker.task === null ? <Text size="md" color="secondary">The task is too long to show here.</Text> : <MarkdownBlock text={worker.task} color={palette.link} linkImages />}
      </Message>
      <Message face={<WorkerFace />} name={worker.title} note={state}>
        <Steps worker={worker} />
      </Message>
    </Column>
  );
}
