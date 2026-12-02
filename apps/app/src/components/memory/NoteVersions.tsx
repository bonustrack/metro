import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { restoreMemoryVersion, type MemoryNoteDetail, type MemoryVersion } from '@metro-labs/client/api/agent-memory';
import type { Member } from '@metro-labs/client/api/organization';
import { TextEditor } from '../TextEditor.js';
import { AskDialog } from '../settings/AskDialog.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { versionLine, versionTitle } from '../../lib/agent-memory.js';
import { refreshMemory, useMemoryVersionQuery } from '../../lib/memory-queries.js';
import { queryError } from '../../lib/queries.js';

const VERSIONS_NOTE = 'Every change keeps the version before. The oldest ones go once this agent keeps 24 MB of them. Open one to read it.';

interface Restoring {
  open: boolean;
  busy: boolean;
  error: string | null;
  show: () => void;
  close: () => void;
  run: () => void;
}

function useRestore(agent: string, id: string, revision: number, done: () => void): Restoring {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (): void => {
    setBusy(true);
    setError(null);
    restoreMemoryVersion(agent, id, revision)
      .then(() => refreshMemory(client))
      .then(() => {
        setOpen(false);
        done();
      })
      .catch((err: unknown) => { setError(queryError(err, 'Could not bring this version back.')); })
      .finally(() => { setBusy(false); });
  };
  return { open, busy, error, show: () => { setError(null); setOpen(true); }, close: () => { if (!busy) setOpen(false); }, run };
}

function Restore({ agent, id, revision, done }: { agent: string; id: string; revision: number; done: () => void }): ReactNode {
  const restore = useRestore(agent, id, revision, done);
  const lines = [`This saves the text of version ${String(revision)} as the newest version. Nothing is lost: the current one stays in the list.`];
  return (
    <>
      <Button size="md" color="secondary" label="Restore" onPress={restore.show} />
      <AskDialog open={restore.open} title="Restore this version" lines={lines} action="Restore" busy={restore.busy} error={restore.error} onClose={restore.close} onConfirm={restore.run} />
    </>
  );
}

interface ShownProps {
  agent: string;
  id: string;
  version: MemoryVersion;
  admin: boolean;
  done: () => void;
}

function ShownVersion({ agent, id, version, admin, done }: ShownProps): ReactNode {
  const { data, error, refetch } = useMemoryVersionQuery(agent, id, version.revision);
  const action = admin && !version.deleted ? <Restore agent={agent} id={id} revision={version.revision} done={done} /> : undefined;
  if (data === undefined && error !== null) return <ErrorState title="Could not read this version" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  return (
    <Group label={versionTitle(version)} action={action} wide>
      {data === undefined ? <RowsSkeleton rows={3} leading={false} trailing={false} /> : <TextEditor label="Text" name="memory-version" value={data.text ?? ''} disabled onChangeText={() => undefined} />}
    </Group>
  );
}

interface NoteVersionsProps {
  agent: string;
  detail: MemoryNoteDetail;
  members: readonly Member[];
  admin: boolean;
}

export function NoteVersions({ agent, detail, members, admin }: NoteVersionsProps): ReactNode {
  const [shown, setShown] = useState<number | null>(null);
  const { note, versions } = detail;
  const open = versions.find((row) => row.revision === shown && row.revision !== note.revision);
  return (
    <>
      <Group label="Versions" note={VERSIONS_NOTE}>
        {versions.map((row) => {
          const current = row.revision === note.revision;
          return (
            <Item key={row.revision} title={versionTitle(row)} subtitle={versionLine(row, members)} value={current ? 'Current' : row.revision === shown ? 'Shown below' : undefined}
              chevron={!current} onPress={current || row.deleted ? undefined : () => { setShown(row.revision); }} />
          );
        })}
      </Group>
      {open === undefined ? null : <ShownVersion agent={agent} id={note.id} version={open} admin={admin} done={() => { setShown(null); }} />}
    </>
  );
}
