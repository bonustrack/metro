import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { ErrorState } from './ui/ErrorState.js';
import { Skeleton, SkeletonBlock } from './ui/Skeleton.js';
import { Dropdown } from './Dropdown.js';
import { Group } from './ui/Group.js';
import { Control, Fact, NoteRow } from './settings/rows.js';
import { queryError } from '../lib/queries.js';
import { instanceLabel, linkServer, unlinkServer, type FoundInstance } from '@metro-labs/client/api/aws';
import { refreshAws, useInstancesQuery, useServerLinkQuery } from '../lib/aws-queries.js';
import type { BoxServer } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';

const TITLE = 'AWS';
const PICK_TITLE = 'Link to its AWS server';
const PICK_NOTE = 'Pick the instance this server runs on. Metro tags it and shows its charts, size and storage.';
const MEMBER_NOTE = 'Only an admin of the organization can link it.';
const CHOOSE_WIDTH = 128;
const CHOOSE_HEIGHT = 32;

interface Busy {
  busy: boolean;
  error: string | null;
  run: (job: () => Promise<unknown>, failure: string) => void;
}

function useBusy(): Busy {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (job: () => Promise<unknown>, failure: string): void => {
    setBusy(true);
    setError(null);
    job()
      .then(() => refreshAws(client))
      .catch((err: unknown) => {
        setError(queryError(err, failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, run };
}

const Note = ({ text, danger = false }: { text: string; danger?: boolean }): ReactNode => <NoteRow text={text} danger={danger} />;

function candidates(found: FoundInstance[], server: BoxServer): FoundInstance[] {
  const node = server.host.split('.')[0] ?? '';
  const free = found.filter((i) => i.agentId === null || i.agentId === server.id);
  return [...free.filter((i) => i.node === node), ...free.filter((i) => i.node !== node)];
}

function PickerSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Control title={PICK_TITLE} note={PICK_NOTE}>
        <SkeletonBlock width={CHOOSE_WIDTH} height={CHOOSE_HEIGHT} radius={CHOOSE_HEIGHT / 2} />
      </Control>
    </Skeleton>
  );
}

function Picker({ server }: { server: BoxServer }): ReactNode {
  const [open, setOpen] = useState(false);
  const found = useInstancesQuery(open);
  const action = useBusy();
  if (!open) {
    return (
      <Control title={PICK_TITLE} note={PICK_NOTE}>
        <Button
          size="md"
          color="secondary"
          label="Find servers"
          onPress={() => {
            setOpen(true);
          }}
        />
      </Control>
    );
  }
  if (found.data === undefined)
    return found.error === null ? <PickerSkeleton /> : <ErrorState title="Could not list the servers in AWS" text={queryError(found.error, 'AWS did not answer.')} onRetry={found.refetch} />;
  const list = candidates(found.data.instances, server);
  return (
    <>
      {found.data.errors.map((e) => (
        <Note key={e.accountId} text={`AWS account ${e.accountId}: ${e.error}`} danger />
      ))}
      <Control title={PICK_TITLE} note={list.length === 0 ? 'No free server in the connected accounts.' : PICK_NOTE}>
        {list.length === 0 || action.busy ? null : (
          <Dropdown
            label="AWS servers"
            button={{ label: 'Choose a server', color: 'secondary', size: 'sm' }}
            items={list.map((i) => ({
              label: `${instanceLabel(i)} · ${i.accountId}`,
              onSelect: () => {
                action.run(() => linkServer(server.id, i), 'Could not link the server.');
              },
            }))}
          />
        )}
      </Control>
      {action.error === null ? null : <Note text={action.error} danger />}
    </>
  );
}

function Linked({ server, accountId, region, instanceId }: { server: BoxServer; accountId: string | null; region: string; instanceId: string }): ReactNode {
  const action = useBusy();
  return (
    <Group label={TITLE}>
      <Fact label="AWS account" value={accountId ?? 'Unknown'} />
      <Fact label="Instance" value={`${instanceId} · ${region}`} />
      {activeAccount()?.role === 'admin' ? (
        <Control title="Unlink" note="Metro forgets which instance this is. Nothing changes in AWS.">
          <Button
            size="md"
            color="secondary"
            label="Unlink"
            loading={action.busy}
            disabled={action.busy}
            onPress={() => {
              action.run(() => unlinkServer(server.id), 'Could not unlink the server.');
            }}
          />
        </Control>
      ) : null}
      {action.error === null ? null : <Note text={action.error} danger />}
    </Group>
  );
}

export function ServerAwsSection({ server }: { server: BoxServer }): ReactNode {
  const link = useServerLinkQuery(server.id);
  const view = link.data;
  if (view === undefined || view.mode === 'metro') return null;
  if (view.mode === 'linked') return <Linked server={server} accountId={view.accountId} region={view.region} instanceId={view.instanceId} />;
  if (view.connections === 0) return null;
  return <Group label={TITLE}>{activeAccount()?.role === 'admin' ? <Picker server={server} /> : <Note text={MEMBER_NOTE} />}</Group>;
}
