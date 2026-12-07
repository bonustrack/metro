import { type ReactNode } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import type { MemoryNote, MemoryNoteDetail } from '@metro-labs/client/api/agent-memory';
import type { MemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { Member } from '@metro-labs/client/api/organization';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { noteLink, noteTitle } from '../memory-tree.js';
import { TextEditor } from '../TextEditor.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups } from '../ui/Group.js';
import { RowsSkeleton, SkeletonLine } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { NoteActions } from './NoteActions.js';
import { NoteFrame, noteTrail } from './NoteFrame.js';
import { NoteVersions } from './NoteVersions.js';
import { useMembers } from './members.js';
import { useNoteEdit, type NoteEdit } from './note-edit.js';
import { changeLine, folderOf, noteAtPath } from '../../lib/agent-memory.js';
import { isShared, placeTarget, placeWords, type MemoryPlace } from '../../lib/memory-place.js';
import { useMemoryNoteQuery, useMemoryUsageQuery, useNoteListQuery } from '../../lib/memory-queries.js';
import { NOTE_READS_DAYS, readsLine } from '../../lib/memory-usage.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';

const NOTE_LINE = 26;
const LINE_PENDING = 200;

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

interface PageProps {
  place: MemoryPlace;
  path: string;
}

function Conflict({ place, edit }: { place: MemoryPlace; edit: NoteEdit }): ReactNode {
  return (
    <Column gap={8}>
      <Text size="md" color="danger">{placeWords(place).conflict}</Text>
      <Row>
        <Button size="md" color="secondary" label="Reload" loading={edit.busy} disabled={edit.busy} onPress={edit.reload} />
      </Row>
    </Column>
  );
}

function NoteText({ place, path, detail, edit }: PageProps & { detail: MemoryNoteDetail; edit: NoteEdit }): ReactNode {
  if (edit.editing) return <TextEditor label="Text" name="memory-note" value={edit.draft} disabled={edit.busy} onChangeText={edit.change} />;
  if (detail.note.deleted || detail.text === null) return <StateBlock icon="documentText" title="This note was deleted" text="Its versions are below. An admin can bring one back." />;
  return (
    <MarkdownBlock
      text={detail.text}
      size={FONT_SIZE.md}
      lineHeight={NOTE_LINE}
      resolveLink={(href) => {
        const linked = noteLink(path, href);
        return linked === null ? null : routeHash(placeTarget(place, linked));
      }}
    />
  );
}

interface LoadedProps extends PageProps {
  note: MemoryNote;
  taken: readonly string[];
  members: readonly Member[] | null;
}

interface BodyProps extends PageProps {
  detail: MemoryNoteDetail;
  members: readonly Member[];
  edit: NoteEdit;
  admin: boolean;
}

function NoteBody({ place, path, detail, members, edit, admin }: BodyProps): ReactNode {
  return (
    <Groups>
      {admin ? null : <Text size="md" color="secondary">{placeWords(place).member}</Text>}
      {edit.conflict ? <Conflict place={place} edit={edit} /> : null}
      {edit.error === null ? null : <Text size="md" color="danger">{edit.error}</Text>}
      <NoteText place={place} path={path} detail={detail} edit={edit} />
      <NoteVersions place={place} detail={detail} members={members} admin={admin} />
    </Groups>
  );
}

const isFailed = (data: MemoryNoteDetail | undefined, error: Error | null): boolean => data === undefined && error !== null;

function noteReadsLine(note: MemoryNote, usage: MemoryActivity | undefined): string | null {
  if (note.deleted || usage === undefined) return null;
  const counted = usage.notes.find((row) => row.id === note.id) ?? { id: note.id, reads: 0, lastReadAt: null, addedAt: note.updatedAt };
  return readsLine(counted, usage.days);
}

function SubtitleLine({ text }: { text: string }): ReactNode {
  return (
    <Text size="xs" color="secondary" numberOfLines={2}>
      {text}
    </Text>
  );
}

function AgentSubtitle({ agent, note, members }: { agent: string; note: MemoryNote; members: readonly Member[] | null }): ReactNode {
  const usage = useMemoryUsageQuery(agent, NOTE_READS_DAYS);
  if (members === null || (usage.data === undefined && usage.error === null)) return <SkeletonLine width={LINE_PENDING} />;
  return <SubtitleLine text={[changeLine(note, members), noteReadsLine(note, usage.data)].filter((part) => part !== null).join(' · ')} />;
}

function NoteSubtitle({ place, note, members }: { place: MemoryPlace; note: MemoryNote; members: readonly Member[] | null }): ReactNode {
  if (place.kind === 'agent') return <AgentSubtitle agent={place.agent} note={note} members={members} />;
  return members === null ? <SkeletonLine width={LINE_PENDING} /> : <SubtitleLine text={changeLine(note, members, Date.now(), isShared(place))} />;
}

function Loaded({ place, path, note, taken, members }: LoadedProps): ReactNode {
  const { data, error, refetch } = useMemoryNoteQuery(place, note.id);
  const edit = useNoteEdit(place, data);
  const admin = isAdmin();
  const editable = admin && !note.deleted && data !== undefined;
  const action = editable ? <NoteActions place={place} note={note} taken={taken} edit={edit} /> : undefined;
  const failed = isFailed(data, error);
  const ready = data !== undefined && members !== null;
  return (
    <NoteFrame place={place} trail={noteTrail(place, path)} title={noteTitle(path)} subtitle={<NoteSubtitle place={place} note={note} members={members} />} action={action}>
      {failed ? <ErrorState title="Could not read the note" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /> : null}
      {!failed && !ready ? <RowsSkeleton rows={3} leading={false} trailing={false} /> : null}
      {ready ? <NoteBody place={place} path={path} detail={data} members={members} edit={edit} admin={admin} /> : null}
    </NoteFrame>
  );
}

export function MemoryNotePage({ place, path }: PageProps): ReactNode {
  const list = useNoteListQuery(place);
  const members = useMembers();
  const note = list.data === undefined ? null : noteAtPath(list.data, path);
  if (list.data === undefined)
    return (
      <NoteFrame place={place} trail={noteTrail(place, path)} title={noteTitle(path)}>
        <RowsSkeleton rows={3} leading={false} trailing={false} />
      </NoteFrame>
    );
  if (note === null)
    return (
      <NoteFrame place={place} trail={noteTrail(place, path)} title={noteTitle(path)}>
        <StateBlock icon="documentText" title="This note is gone" text={placeWords(place).gone} action={{ label: 'Back to Notes', onPress: () => { go(placeTarget(place, folderOf(path))); } }} />
      </NoteFrame>
    );
  const taken = list.data.notes.filter((row) => !row.deleted).map((row) => row.path);
  return <Loaded key={note.id} place={place} path={path} note={note} taken={taken} members={members} />;
}
