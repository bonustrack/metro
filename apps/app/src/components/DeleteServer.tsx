import { type ReactNode, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Group } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { ConfirmModal } from './ConfirmModal.js';
import { orgKey, queryError, refreshServers } from '../lib/queries.js';
import { deleteServer, deletionLines, fetchDeletion, type Deletable, type DeletionScope } from '@metro-labs/client/api/deletion';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { go } from '../lib/nav.js';

const NOTE = 'Removes the agent from Metro. The machine keeps running.';
const READING = 'Reading this agent…';

const linesOf = (view: Deletable | undefined): string[] => (view === undefined ? [READING] : deletionLines(view));

interface DeleteDialogProps {
  id: string;
  label: string;
  scope: DeletionScope;
  onDeleted: () => Promise<void>;
  onClose: () => void;
}

export function DeleteDialog({ id, label, scope, onDeleted, onClose }: DeleteDialogProps): ReactNode {
  const key = scope === 'admin' ? ['admin', 'deletion', id] : orgKey('deletion', id);
  const preview = useQuery({ queryKey: key, queryFn: () => fetchDeletion(id, scope), staleTime: 0, gcTime: 0, retry: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = preview.data;
  const run = (): void => {
    if (ready === undefined) return;
    setBusy(true);
    setError(null);
    deleteServer(id, ready, scope)
      .then(onDeleted)
      .catch((err: unknown) => {
        setError(queryError(err, 'Could not delete the agent.'));
        setBusy(false);
      });
  };
  const readError = preview.error === null ? null : queryError(preview.error, 'Could not read this agent.');
  return (
    <ConfirmModal
      open
      title={`Delete ${label}?`}
      lines={readError === null ? linesOf(preview.data) : []}
      confirmLabel="Delete agent"
      busy={busy}
      blocked={ready === undefined}
      error={error ?? readError}
      onClose={() => {
        if (!busy) onClose();
      }}
      onConfirm={run}
    />
  );
}

function DeleteServerDialog({ server, onClose }: { server: Server; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  return (
    <DeleteDialog
      id={server.id}
      label={serverLabel(server)}
      scope="organization"
      onDeleted={async () => {
        await refreshServers(client);
        go({ kind: 'machines' });
      }}
      onClose={onClose}
    />
  );
}

function DeleteServerRow({ server }: { server: Server }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Item
        title={`Delete ${serverLabel(server)}`}
        subtitle={NOTE}
        danger
        chevron={false}
        onPress={() => {
          setOpen(true);
        }}
      />
      {open ? (
        <DeleteServerDialog
          server={server}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

export function DeleteServerSection({ server }: { server: Server }): ReactNode {
  return (
    <Group label="Danger">
      <DeleteServerRow server={server} />
    </Group>
  );
}
