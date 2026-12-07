import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Row } from '@stage-labs/kit/react-native/row';
import type { MemoryNote } from '@metro-labs/client/api/agent-memory';
import { DeleteMenu } from '../DeleteMenu.js';
import { noteTitle } from '../memory-tree.js';
import { NameModal } from '../NameModal.js';
import type { NoteEdit } from './note-edit.js';
import { folderOf, movePathProblem } from '../../lib/agent-memory.js';
import { placeCalls, placeTarget, placeWords, type MemoryPlace } from '../../lib/memory-place.js';
import { refreshMemory } from '../../lib/memory-queries.js';
import { go } from '../../lib/nav.js';

interface NoteActionsProps {
  place: MemoryPlace;
  note: MemoryNote;
  taken: readonly string[];
  edit: NoteEdit;
}

function MoveModal({ place, note, taken, open, onClose }: Omit<NoteActionsProps, 'edit'> & { open: boolean; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  return (
    <NameModal
      key={open ? note.path : 'closed'}
      title="Move note"
      action="Move"
      field="Path"
      placeholder="people/less.md"
      text="Folders are made as needed. The note keeps its versions."
      initial={note.path}
      failure="Could not move the note."
      open={open}
      onClose={onClose}
      onSubmit={async (path) => {
        const problem = movePathProblem(path, note.path, taken);
        if (problem !== null) throw new Error(problem);
        const moved = await placeCalls(place).move(note.id, path, note.revision);
        await refreshMemory(client);
        go(placeTarget(place, moved.path));
      }}
    />
  );
}

function EditButtons({ edit }: { edit: NoteEdit }): ReactNode {
  return (
    <Row gap={12} align="center">
      <Button size="md" color="secondary" label="Cancel" disabled={edit.busy} onPress={edit.cancel} />
      <Button size="md" color="primary" label={edit.busy ? 'Saving…' : 'Save'} loading={edit.busy} disabled={edit.busy || !edit.changed || edit.conflict} onPress={edit.save} />
    </Row>
  );
}

export function NoteActions({ place, note, taken, edit }: NoteActionsProps): ReactNode {
  const client = useQueryClient();
  const [moving, setMoving] = useState(false);
  if (edit.editing) return <EditButtons edit={edit} />;
  const title = noteTitle(note.path);
  return (
    <Row gap={12} align="center">
      <Button size="md" color="secondary" label="Edit" onPress={edit.start} />
      <DeleteMenu
        label={`Actions for ${title}`}
        items={[{ label: 'Move', onSelect: () => { setMoving(true); } }]}
        action="Delete note"
        title="Delete this note?"
        name={title}
        lines={[`“${title}” ${placeWords(place).leaves}. Its versions are kept, so an admin can bring it back.`]}
        failure="Could not delete the note."
        run={async () => {
          await placeCalls(place).remove(note.id, note.revision);
          await refreshMemory(client);
        }}
        onDone={() => { go(placeTarget(place, folderOf(note.path))); }}
      />
      <MoveModal place={place} note={note} taken={taken} open={moving} onClose={() => { setMoving(false); }} />
    </Row>
  );
}
