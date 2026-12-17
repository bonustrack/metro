import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { changeRoutine, createRoutine, type RoutinePage } from '@metro-labs/client/api/routines';
import { NotFoundError } from '@metro-labs/client/api/client';
import { boxesOf, type BoxServer } from '@metro-labs/client/api/servers';
import { routeHash } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { Actions } from '../ui/Actions.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups } from '../ui/Group.js';
import { PageHeader, type Crumb } from '../ui/PageHeader.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { RoutineForm } from './RoutineForm.js';
import { deviceZone, draftOf, inputOfDraft, type RoutineDraft } from '../../lib/metro-routines.js';
import { go } from '../../lib/nav.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { keepRoutine, useRoutineQuery } from '../../lib/routine-queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const LIST: Selection = { kind: 'org-scheduled' };
const UPDATING = 'metro.box is being updated. Try again in a minute.';
const FIELDS_PENDING = { rows: 4, title: 120, subtitle: 260 } as const;

export const scheduledCrumb = (): Crumb => ({ label: 'Scheduled', href: routeHash(LIST) });

const failureWords = (err: unknown, fallback: string): string => (err instanceof NotFoundError ? UPDATING : queryError(err, fallback));

interface FormPageProps {
  start: RoutineDraft;
  boxes: BoxServer[] | null;
  label: string;
  busyLabel: string;
  back: Selection;
  failure: string;
  save: (draft: RoutineDraft) => Promise<RoutinePage> | string;
}

function FormPage({ start, boxes, label, busyLabel, back, failure, save }: FormPageProps): ReactNode {
  const client = useQueryClient();
  const [draft, setDraft] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (): void => {
    if (busy) return;
    const saving = save(draft);
    if (typeof saving === 'string') {
      setError(saving);
      return;
    }
    setBusy(true);
    setError(null);
    saving
      .then((page) => {
        keepRoutine(client, page);
        go({ kind: 'org-routine', id: page.routine.id });
      })
      .catch((err: unknown) => {
        setError(failureWords(err, failure));
        setBusy(false);
      });
  };
  return (
    <>
      <RoutineForm draft={draft} boxes={boxes} disabled={busy} onChange={(next) => { setDraft(next); setError(null); }} />
      <Actions error={error} cancel={{ onPress: () => { go(back); }, disabled: busy }} main={{ label: busy ? busyLabel : label, busy, onPress: submit }} />
    </>
  );
}

function Frame({ trail, title, subtitle, children }: { trail: Crumb[]; title: string; subtitle?: string; children: ReactNode }): ReactNode {
  useDocumentTitle(title);
  return (
    <Groups>
      <PageHeader crumbs={[scheduledCrumb(), ...trail]} title={title} subtitle={subtitle} />
      {children}
    </Groups>
  );
}

function createFrom(draft: RoutineDraft): Promise<RoutinePage> | string {
  const input = inputOfDraft(draft);
  return typeof input === 'string' ? input : createRoutine(input);
}

function NewBody({ agent }: { agent: string | undefined }): ReactNode {
  const servers = useServersQuery();
  if (servers.data === undefined)
    return servers.error === null ? <RowsSkeleton {...FIELDS_PENDING} /> : <ErrorState title="Could not load the agents" text={queryError(servers.error, 'metro.box did not answer.')} onRetry={servers.refetch} />;
  const boxes = boxesOf(servers.data);
  if (boxes.length === 0)
    return <StateBlock icon="clock" title="No agent can run a routine yet" text="A routine runs on an agent's server. Add an agent with a server first." action={{ label: 'Back to Scheduled', onPress: () => { go(LIST); } }} />;
  return <FormPage start={draftOf(null, (boxes.find((box) => box.id === agent) ?? boxes[0])?.id ?? null, deviceZone())} boxes={boxes} label="Add routine" busyLabel="Adding…" back={LIST} failure="Could not add the routine." save={createFrom} />;
}

export function NewRoutinePage({ agent }: { agent?: string | undefined }): ReactNode {
  return (
    <Frame trail={[{ label: 'New routine' }]} title="New routine" subtitle="The agent does this by itself at the times you set. Each run is a chat you can open.">
      <NewBody agent={agent} />
    </Frame>
  );
}

function EditBody({ id }: { id: string }): ReactNode {
  const read = useRoutineQuery(id);
  const back: Selection = { kind: 'org-routine', id };
  if (read.data === undefined)
    return read.error === null ? <RowsSkeleton {...FIELDS_PENDING} /> : <ErrorState title="Could not read that routine" text={queryError(read.error, 'metro.box did not answer.')} onRetry={read.refetch} />;
  if (!read.data.routine.manage)
    return <StateBlock icon="clock" title="You cannot change this routine" text="Only the person who made it or an admin can." action={{ label: 'Back to the routine', onPress: () => { go(back); } }} />;
  const save = (draft: RoutineDraft): Promise<RoutinePage> | string => {
    const input = inputOfDraft(draft);
    return typeof input === 'string' ? input : changeRoutine(id, { title: input.title, prompt: input.prompt, rule: input.rule });
  };
  return <FormPage start={draftOf(read.data, read.data.routine.agent, deviceZone())} boxes={null} label="Save" busyLabel="Saving…" back={back} failure="Could not save the routine." save={save} />;
}

export function EditRoutinePage({ id }: { id: string }): ReactNode {
  const read = useRoutineQuery(id);
  const name = read.data?.routine.title ?? 'Routine';
  return (
    <Frame trail={[{ label: name, href: routeHash({ kind: 'org-routine', id }) }, { label: 'Edit' }]} title="Edit routine">
      <EditBody id={id} />
    </Frame>
  );
}
