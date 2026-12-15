import { type ReactNode, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Button } from '@stage-labs/kit/react-native/button';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { deleteSchedule, fetchScheduleDetail, runSchedule, type JobDetail, type Schedules } from '@metro-labs/client/api/schedules';
import { DeleteMenu } from '../DeleteMenu.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { LogBlock } from '../ui/LogBlock.js';
import { PageTitleSkeleton, type Crumb } from '../ui/PageHeader.js';
import { Skeleton, SkeletonText, type SkeletonWidth } from '../ui/Skeleton.js';
import { PHONE_PAD, READABLE_WIDTH } from '../ui/sizes.js';
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { ErrorState } from '../ui/ErrorState.js';
import { useAgentName } from '../../lib/agent-hooks.js';
import { go } from '../../lib/nav.js';
import { boxKey, queryError, refresh, useBoxQuery } from '../../lib/queries.js';
import { routineTitle, scheduleWords } from '../../lib/routine-words.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useDocumentTitle } from '../../lib/title.js';
import { timeOf } from '../../lib/when-words.js';

const KIND: Record<JobDetail['kind'], string> = { timer: 'A systemd timer', 'cron-agent': 'The agent’s crontab' };
const RUNS = 'Runs';
const DETAILS = { label: 'Details', schedule: 'Schedule', runsAs: 'Runs as', where: 'Where', command: 'Command' } as const;
const PENDING = { title: 143, crumb: 114, schedule: 119, runTimes: 71, runTimesNote: 503, scheduleValue: 134, runsAs: 41, where: 142 } as const;

interface Running {
  busy: boolean;
  error: string | null;
  run: () => void;
}

function useRun(id: string): Running {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (): void => {
    setBusy(true);
    setError(null);
    runSchedule(id)
      .then(() => Promise.all([refresh(client, ['schedule', id]), refresh(client, 'schedules')]))
      .catch((err: unknown) => {
        setError(queryError(err, 'Could not start that routine.'));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, run };
}

function resultWord(job: JobDetail, technical: boolean): string {
  if (job.lastResult === null) return 'Not known';
  if (job.lastResult === 'success') return 'Worked';
  return technical ? `Failed (${job.lastResult})` : 'Failed';
}

function Runs({ job, error }: { job: JobDetail; error: string | null }): ReactNode {
  const technical = useTechnicalDetails();
  const failed = job.lastResult !== null && job.lastResult !== 'success';
  if (job.kind !== 'timer')
    return (
      <Group label={RUNS} error={error}>
        <Item title="Run times" subtitle="This kind of routine does not keep them. The output below shows what it wrote." />
      </Group>
    );
  return (
    <Group label={RUNS} error={error}>
      <Item title="Next run" value={job.next === null ? 'Not planned' : timeOf(job.next, technical)} />
      <Item title="Last run" value={job.last === null ? 'Not known' : timeOf(job.last, technical)} />
      <Item title="Last result" value={resultWord(job, technical)} valueTone={failed ? 'danger' : undefined} />
    </Group>
  );
}

function Details({ job }: { job: JobDetail }): ReactNode {
  const technical = useTechnicalDetails();
  return (
    <Group label={DETAILS.label}>
      <Item title={DETAILS.schedule} subtitle={technical ? job.schedule : undefined} value={scheduleWords(job.schedule)} />
      <Item title={DETAILS.runsAs} value={job.runsAs} />
      {technical ? <Item title={DETAILS.where} value={KIND[job.kind]} /> : null}
      {technical ? <Item title={DETAILS.command} subtitle={job.command} /> : null}
    </Group>
  );
}

function Block({ label, note, text, empty }: { label: string; note: string | null; text: string; empty: string }): ReactNode {
  return (
    <Group label={label} note={note ?? undefined}>
      <Column padding={{ y: 12 }}>{text.trim() === '' ? <Text size="xs" color="secondary">{empty}</Text> : <LogBlock text={text} />}</Column>
    </Group>
  );
}

function Routine({ job, error }: { job: JobDetail; error: string | null }): ReactNode {
  const technical = useTechnicalDetails();
  return (
    <>
      <Runs job={job} error={error} />
      <Details job={job} />
      {job.script === null ? null : <Block label="What it does" note={technical ? job.script.path : null} text={job.script.text} empty="The script is empty." />}
      <Block label="Recent output" note={technical ? job.logSource : null} text={job.logs} empty={job.logSource === null ? 'This routine writes no log Metro can find.' : 'Nothing written yet.'} />
      {technical ? <Block label="Definition" note={null} text={job.definition} empty="Nothing to show." /> : null}
    </>
  );
}

function PendingValue({ width }: { width: number }): ReactNode {
  return <SkeletonText size="md" width={width} />;
}

function useNoteWidths(): SkeletonWidth | readonly SkeletonWidth[] {
  const room = Math.min(READABLE_WIDTH, useWindowDimensions().width - 2 * PHONE_PAD);
  return room < PENDING.runTimesNote ? ['100%', PENDING.runTimesNote - room] : PENDING.runTimesNote;
}

function RoutineSkeleton(): ReactNode {
  const note = useNoteWidths();
  return (
    <Skeleton>
      <Groups>
        <Group label={RUNS}>
          <ItemSkeleton title={PENDING.runTimes} subtitle={note} />
        </Group>
        <Group label={DETAILS.label}>
          <Item title={DETAILS.schedule} subtitlePending trailing={<PendingValue width={PENDING.scheduleValue} />} />
          <Item title={DETAILS.runsAs} trailing={<PendingValue width={PENDING.runsAs} />} />
          <Item title={DETAILS.where} trailing={<PendingValue width={PENDING.where} />} />
          <Item title={DETAILS.command} subtitlePending />
        </Group>
      </Groups>
    </Skeleton>
  );
}

interface Head {
  title: string;
  heading: ReactNode;
  subtitle: ReactNode;
  trail: Crumb[];
}

function headOf(job: JobDetail | undefined, pending: boolean): Head {
  const title = job === undefined ? 'Routine' : routineTitle(job.name);
  if (pending) return { title, heading: <PageTitleSkeleton width={PENDING.title} />, subtitle: <SkeletonText size="xs" width={PENDING.schedule} />, trail: [{ label: title, pending: PENDING.crumb }] };
  return { title, heading: title, subtitle: job === undefined ? undefined : scheduleWords(job.schedule), trail: [{ label: title }] };
}

async function removeRoutine(client: QueryClient, project: string, id: string): Promise<void> {
  await deleteSchedule(id);
  client.setQueryData<Schedules>(boxKey('schedules'), (now) => (now === undefined ? undefined : { ...now, jobs: now.jobs.filter((job) => job.id !== id) }));
  go({ kind: 'scheduled', project });
  client.removeQueries({ queryKey: boxKey(['schedule', id]) });
  await client.refetchQueries({ queryKey: boxKey('schedules') });
}

function RoutineMenu({ project, job }: { project: string; job: JobDetail }): ReactNode {
  const client = useQueryClient();
  const agent = useAgentName();
  const name = routineTitle(job.name);
  return (
    <DeleteMenu
      label={`Actions for ${name}`}
      item="Delete"
      action="Delete routine"
      title="Delete this routine?"
      name={name}
      lines={[`${agent} stops doing this at its set times. This cannot be undone.`, "Its script and its past output stay on the agent's server."]}
      failure="Could not delete this routine."
      run={() => removeRoutine(client, project, job.id)}
    />
  );
}

function RoutineActions({ project, job, running, pending }: { project: string; job: JobDetail | undefined; running: Running; pending: boolean }): ReactNode {
  return (
    <Row gap={12} align="center">
      <Button size="md" color="secondary" label="Run now" loading={running.busy} disabled={running.busy || pending} onPress={running.run} />
      {job?.removable === true ? <RoutineMenu project={project} job={job} /> : null}
    </Row>
  );
}

export function RoutinePage({ project, id }: { project: string; id: string }): ReactNode {
  const running = useRun(id);
  const detail = useBoxQuery(['schedule', id], () => fetchScheduleDetail(id), { staleTime: 5_000, refetchInterval: 15_000, retry: false });
  const pending = detail.data === undefined && detail.error === null;
  const head = headOf(detail.data, pending);
  useDocumentTitle(head.title);
  return (
    <AgentDeepPage
      project={project}
      tab="scheduled"
      trail={head.trail}
      title={head.heading}
      subtitle={head.subtitle}
      action={detail.data === undefined && !pending ? undefined : <RoutineActions project={project} job={detail.data} running={running} pending={pending} />}
    >
      {detail.data === undefined ? (
        pending ? <RoutineSkeleton /> : <ErrorState title="Could not read that routine" text={queryError(detail.error, 'The agent did not answer.')} onRetry={detail.refetch} />
      ) : (
        <Routine job={detail.data} error={running.error} />
      )}
    </AgentDeepPage>
  );
}
