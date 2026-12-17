import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { NotFoundError } from '@metro-labs/client/api/client';
import { changeRoutine, deleteRoutine, runRoutine, type RoutinePage, type RoutineRun } from '@metro-labs/client/api/routines';
import { serverLabel } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import type { RunState } from '@metro-labs/core/routine';
import { DotWord, type DotColor } from '../admin/Marks.js';
import { DeleteMenu } from '../DeleteMenu.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { PageHeader, PageTitleSkeleton } from '../ui/PageHeader.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { scheduledCrumb } from './EditRoutine.js';
import { PAUSE_WORDS, RUN_WORD, runFailed, scheduleLine } from '../../lib/metro-routines.js';
import { go } from '../../lib/nav.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { dropRoutine, keepRoutine, useRoutineQuery } from '../../lib/routine-queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useNow } from '../../lib/use-now.js';
import { timeOf } from '../../lib/when-words.js';

const TICK_MS = 15_000;
const PENDING = { title: 150, crumb: 110, schedule: 190 } as const;
const RUN_DOT: Record<RunState, DotColor> = { starting: 'white', running: 'white', done: 'success', error: 'danger', stopped: 'grey', failed: 'danger' };
const DATE: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };

const backToList = (): void => {
  go({ kind: 'org-scheduled' });
};

interface Acting {
  busy: boolean;
  error: string | null;
  act: (call: () => Promise<RoutinePage>, failure: string) => void;
}

function useActing(): Acting {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = (call: () => Promise<RoutinePage>, failure: string): void => {
    if (busy) return;
    setBusy(true);
    setError(null);
    call()
      .then((page) => {
        keepRoutine(client, page);
      })
      .catch((err: unknown) => {
        setError(queryError(err, failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, act };
}

function useAgentWord(agent: string | undefined): string {
  const servers = useServersQuery();
  const server = servers.data?.find((known) => known.id === agent);
  return server === undefined ? 'The agent' : serverLabel(server);
}

function Controls({ page, acting }: { page: RoutinePage; acting: Acting }): ReactNode {
  const client = useQueryClient();
  const { routine } = page;
  const agent = useAgentWord(routine.agent);
  const toggle = (): void => {
    acting.act(() => changeRoutine(routine.id, { enabled: !routine.enabled }), routine.enabled ? 'Could not pause the routine.' : 'Could not resume the routine.');
  };
  const remove = async (): Promise<void> => {
    await deleteRoutine(routine.id);
    backToList();
    dropRoutine(client, routine.id);
  };
  return (
    <Row gap={12} align="center">
      <Button size="md" color="secondary" label="Run now" loading={acting.busy} disabled={acting.busy} onPress={() => { acting.act(() => runRoutine(routine.id), 'Could not start the routine.'); }} />
      <DeleteMenu
        label={`Actions for ${routine.title}`}
        items={[
          { label: routine.enabled ? 'Pause' : 'Resume', icon: routine.enabled ? 'pause' : 'play', onSelect: toggle },
          { label: 'Edit', icon: 'pencil', onSelect: () => { go({ kind: 'org-routine', id: routine.id, edit: true }); } },
        ]}
        item="Delete"
        action="Delete routine"
        title={`Delete ${routine.title}?`}
        lines={[`${agent} stops doing this at its set times.`, 'The chats of its past runs are deleted too. This cannot be undone.']}
        failure="Could not delete this routine."
        run={remove}
      />
    </Row>
  );
}

function nextWords(page: RoutinePage, now: number): string {
  const { routine } = page;
  if (!routine.enabled) return 'Paused';
  return routine.nextAt === null ? 'Not planned' : timeOf(new Date(routine.nextAt).toISOString(), false, now);
}

function Details({ page, error }: { page: RoutinePage; error: string | null }): ReactNode {
  const now = useNow(TICK_MS);
  const { routine } = page;
  const agent = useAgentWord(routine.agent);
  return (
    <Group label="Details" error={error} note={routine.paused === null ? undefined : PAUSE_WORDS[routine.paused]}>
      <Item title="Agent" value={agent} href={routeHash({ kind: 'home', project: routine.agent })} chevron={false} />
      <Item title="Next run" value={nextWords(page, now)} />
      <Item title="Made by" value={routine.by ?? 'Someone who left'} />
    </Group>
  );
}

function RunRow({ run }: { run: RoutineRun }): ReactNode {
  return (
    <Item
      title={new Date(run.at).toLocaleString(undefined, DATE)}
      subtitle={run.error ?? undefined}
      subtitleTone={run.error === null ? undefined : 'danger'}
      href={routeHash({ kind: 'chat', id: run.chat })}
      label={`Open the run of ${new Date(run.at).toLocaleString(undefined, DATE)}`}
      trailing={<DotWord color={RUN_DOT[run.state]} word={RUN_WORD[run.state]} danger={runFailed(run)} />}
    />
  );
}

function Runs({ runs }: { runs: RoutineRun[] }): ReactNode {
  return (
    <Group label="Runs" note={runs.length === 0 ? undefined : 'Each run is a chat. Open one to read what the agent did.'}>
      {runs.length === 0 ? <Item title="No run yet" subtitle="Runs show here, newest first. Run now starts one." /> : null}
      {runs.map((run) => (
        <RunRow key={run.chat} run={run} />
      ))}
    </Group>
  );
}

function Loaded({ page, error }: { page: RoutinePage; error: string | null }): ReactNode {
  return (
    <>
      <Details page={page} error={error} />
      <Group label="What the agent does">
        <Column padding={{ y: 12 }}>
          <Text size="md" selectable>
            {page.prompt}
          </Text>
        </Column>
      </Group>
      <Runs runs={page.runs} />
    </>
  );
}

function Gone(): ReactNode {
  return <StateBlock icon="clock" title="This routine is gone" text="It was deleted, or it belongs to another organization." action={{ label: 'Back to Scheduled', onPress: backToList }} />;
}

export function KeptRoutinePage({ id }: { id: string }): ReactNode {
  const read = useRoutineQuery(id);
  const acting = useActing();
  const page = read.data;
  const title = page?.routine.title ?? 'Routine';
  useDocumentTitle(title);
  if (page === undefined && read.error !== null)
    return (
      <Groups>
        <PageHeader crumbs={[scheduledCrumb(), { label: title }]} title={title} />
        {read.error instanceof NotFoundError ? <Gone /> : <ErrorState title="Could not read that routine" text={queryError(read.error, 'metro.box did not answer.')} onRetry={read.refetch} />}
      </Groups>
    );
  if (page === undefined)
    return (
      <Groups>
        <PageHeader crumbs={[scheduledCrumb(), { label: title, pending: PENDING.crumb }]} title={<PageTitleSkeleton width={PENDING.title} />} subtitle={<SkeletonText size="xs" width={PENDING.schedule} />} />
        <RowsSkeleton rows={3} title={90} value={110} />
        <RowsSkeleton rows={3} title={150} subtitle={220} />
      </Groups>
    );
  return (
    <Groups>
      <PageHeader crumbs={[scheduledCrumb(), { label: title }]} title={title} subtitle={scheduleLine(page.routine.rule)} action={page.routine.manage ? <Controls page={page} acting={acting} /> : undefined} />
      <Loaded page={page} error={acting.error} />
    </Groups>
  );
}
