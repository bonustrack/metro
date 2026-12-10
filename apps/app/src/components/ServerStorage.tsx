import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Spinner } from './Spinner.js';
import { ErrorState } from './ui/ErrorState.js';
import { Skeleton, SkeletonBlock } from './ui/Skeleton.js';
import { Dropdown } from './Dropdown.js';
import { ConfirmModal } from './ConfirmModal.js';
import { Group } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { Control, Fact, FactSkeleton, NoteRow } from './settings/rows.js';
import { orgKey, queryError, useStorageQuery } from '../lib/queries.js';
import { applying, diskText, growDisk, growRunning, growText, monthlyDisk, type GrowJob, type StorageView } from '@metro-labs/client/api/storage';
import { activeAccount } from '@metro-labs/client/auth/account';

type Growable = Extract<StorageView, { growable: true }>;

const TITLE = 'Storage';
const GROW_TITLE = 'Grow disk';
const GROW_NOTE = 'A disk can only grow. The server restarts once, about 1 minute offline.';
const NO_BIGGER = 'Metro offers no bigger size for this disk.';
const MEMBER_NOTE = 'Only an admin of the organization can grow the disk.';
const WAIT_NOTE = 'AWS is moving the server between states. Wait until it runs.';
const DISK = 'Disk';
const DISK_PENDING = 185;
const PICK_WIDTH = 113;
const PICK_HEIGHT = 32;

interface Grow {
  busy: boolean;
  error: string | null;
  run: (sizeGib: number, then: () => void) => void;
  clear: () => void;
}

function useGrow(serverId: string): Grow {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (sizeGib: number, then: () => void): void => {
    setBusy(true);
    setError(null);
    growDisk(serverId, sizeGib)
      .then(async (view) => {
        client.setQueryData(orgKey('storage', serverId), view);
        then();
        await client.invalidateQueries({ queryKey: orgKey('storage', serverId) });
      })
      .catch((err: unknown) => {
        setError(queryError(err, 'Could not grow the disk.'));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const clear = (): void => {
    setError(null);
  };
  return { busy, error, run, clear };
}

function confirmLines(view: Growable, sizeGib: number): string[] {
  const price = view.gbMonthUsd === null ? [] : [`AWS bills about ${monthlyDisk(sizeGib, view.gbMonthUsd)} for it, ${monthlyDisk(view.sizeGib, view.gbMonthUsd)} now.`];
  const restart =
    view.state === 'running'
      ? 'Then the server restarts once to use it. Your agent is offline about a minute and its session restarts.'
      : 'The server is stopped, so it uses the new space when it starts.';
  return [
    `AWS grows the disk from ${String(view.sizeGib)} to ${String(sizeGib)} GB. This cannot be undone.`,
    restart,
    ...price,
    'The next change waits until this one is done, which can take a few hours.',
  ];
}

function Notice({ text }: { text: string }): ReactNode {
  return (
    <Group label={TITLE}>
      <NoteRow text={text} />
    </Group>
  );
}

function JobRow({ job }: { job: GrowJob }): ReactNode {
  const running = growRunning(job);
  return (
    <Item
      title={running ? 'Growing' : 'Last change'}
      subtitle={growText(job)}
      subtitleTone={job.phase === 'failed' ? 'danger' : 'secondary'}
      trailing={running ? <Spinner /> : undefined}
    />
  );
}

function Controls({ view, onPick }: { view: Growable; onPick: (sizeGib: number) => void }): ReactNode {
  if (growRunning(view.job)) return null;
  if (activeAccount()?.role !== 'admin') return <Control title={GROW_TITLE} note={MEMBER_NOTE} />;
  if (applying(view.modification)) {
    const progress = view.modification?.progress ?? 0;
    return <Control title={GROW_TITLE} note={`AWS is still applying the last change (${String(progress)}%). You can grow it again after.`} />;
  }
  if (view.state !== 'running' && view.state !== 'stopped') return <Control title={GROW_TITLE} note={WAIT_NOTE} />;
  if (view.options.length === 0) return <Control title={GROW_TITLE} note={NO_BIGGER} />;
  return (
    <Control title={GROW_TITLE} note={GROW_NOTE}>
      <Dropdown
        label="Disk sizes"
        button={{ label: 'Choose a size', color: 'secondary', size: 'sm' }}
        items={view.options.map((sizeGib) => ({
          label: diskText(sizeGib, '', view.gbMonthUsd),
          onSelect: () => {
            onPick(sizeGib);
          },
        }))}
      />
    </Control>
  );
}

function GrowableStorage({ serverId, view }: { serverId: string; view: Growable }): ReactNode {
  const grow = useGrow(serverId);
  const [picked, setPicked] = useState<number | null>(null);
  const close = (): void => {
    if (grow.busy) return;
    setPicked(null);
    grow.clear();
  };
  return (
    <Group label={TITLE}>
      <Fact label={DISK} value={diskText(view.sizeGib, view.type, view.gbMonthUsd)} />
      {view.job === null ? null : <JobRow job={view.job} />}
      <Controls view={view} onPick={setPicked} />
      {picked === null ? null : (
        <ConfirmModal
          open
          title={`Grow the disk to ${String(picked)} GB`}
          lines={confirmLines(view, picked)}
          confirmWord="grow"
          confirmLabel="Grow"
          busy={grow.busy}
          error={grow.error}
          onClose={close}
          onConfirm={() => {
            grow.run(picked, () => {
              setPicked(null);
            });
          }}
        />
      )}
    </Group>
  );
}

function StorageSkeleton(): ReactNode {
  const control =
    activeAccount()?.role === 'admin' ? (
      <Control title={GROW_TITLE} note={GROW_NOTE}>
        <SkeletonBlock width={PICK_WIDTH} height={PICK_HEIGHT} radius={PICK_HEIGHT / 2} />
      </Control>
    ) : (
      <Control title={GROW_TITLE} note={MEMBER_NOTE} />
    );
  return (
    <Skeleton>
      <FactSkeleton label={DISK} value={DISK_PENDING} long />
      {control}
    </Skeleton>
  );
}

export function ServerStorageSection({ serverId, launchedOnly = false }: { serverId: string; launchedOnly?: boolean }): ReactNode {
  const storage = useStorageQuery(serverId);
  if (storage.data === null) return null;
  if (launchedOnly && storage.data?.growable !== true) return null;
  if (storage.data === undefined) {
    return (
      <Group label={TITLE}>
        {storage.error === null ? <StorageSkeleton /> : <ErrorState title="Could not read the disk of this server" text={queryError(storage.error, 'Metro did not answer.')} onRetry={storage.refetch} />}
      </Group>
    );
  }
  if (!storage.data.growable) return <Notice text={storage.data.reason} />;
  return <GrowableStorage serverId={serverId} view={storage.data} />;
}
