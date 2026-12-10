import { type ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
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
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { PHONE_PAD } from '../ui/sizes.js';
import { NoteActions, NoteActionsPending } from './NoteActions.js';
import { NoteFrame, noteTrail } from './NoteFrame.js';
import { NoteVersions } from './NoteVersions.js';
import { useNoteEdit, type NoteEdit } from './note-edit.js';
import { changeLine, folderOf, noteAtPath } from '../../lib/agent-memory.js';
import { useMembers } from '../../lib/members.js';
import { isShared, placeTarget, placeWords, type MemoryPlace } from '../../lib/memory-place.js';
import { useMemoryNoteQuery, useMemoryUsageQuery, useNoteListQuery } from '../../lib/memory-queries.js';
import { NOTE_READS_DAYS, readsLine } from '../../lib/memory-usage.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';

const NOTE_LINE = 26;
const SUBTITLE_PENDING: Record<MemoryPlace['kind'], number> = { agent: 470, store: 190 };
const TEXT_PENDING = [380, 520, 450, 600, 310, 560, 490, 240];

const styles = StyleSheet.create({ line: { height: NOTE_LINE, justifyContent: 'center' } });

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

function DeletedNote(): ReactNode {
  return <StateBlock icon="documentText" title="This note was deleted" text="Its versions are below. An admin can bring one back." />;
}

function NoteText({ place, path, detail, edit }: PageProps & { detail: MemoryNoteDetail; edit: NoteEdit }): ReactNode {
  if (edit.editing) return <TextEditor label="Text" name="memory-note" value={edit.draft} disabled={edit.busy} onChangeText={edit.change} />;
  if (detail.note.deleted || detail.text === null) return <DeletedNote />;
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

export function MemberLine({ place, admin }: { place: MemoryPlace; admin: boolean }): ReactNode {
  if (admin) return null;
  return (
    <Text size="md" color="secondary">
      {placeWords(place).member}
    </Text>
  );
}

function TextPending(): ReactNode {
  return (
    <Skeleton>
      {TEXT_PENDING.map((width, at) => (
        <View key={`${String(at)}:${String(width)}`} style={styles.line}>
          <SkeletonText size="md" width={width} />
        </View>
      ))}
    </Skeleton>
  );
}

function BodyPending({ place, admin, deleted }: { place: MemoryPlace; admin: boolean; deleted: boolean }): ReactNode {
  return (
    <Groups>
      <MemberLine place={place} admin={admin} />
      {deleted ? <DeletedNote /> : <TextPending />}
    </Groups>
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
      <MemberLine place={place} admin={admin} />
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

function SubtitlePending({ kind }: { kind: MemoryPlace['kind'] }): ReactNode {
  const room = useWindowDimensions().width - 2 * PHONE_PAD;
  const width = SUBTITLE_PENDING[kind];
  return <SkeletonText size="xs" width={width > room ? ['100%', width - room] : width} />;
}

function AgentSubtitle({ agent, note, members }: { agent: string; note: MemoryNote; members: readonly Member[] | null }): ReactNode {
  const usage = useMemoryUsageQuery(agent, NOTE_READS_DAYS);
  if (members === null || (usage.data === undefined && usage.error === null)) return <SubtitlePending kind="agent" />;
  return <SubtitleLine text={[changeLine(note, members), noteReadsLine(note, usage.data)].filter((part) => part !== null).join(' · ')} />;
}

function NoteSubtitle({ place, note, members }: { place: MemoryPlace; note: MemoryNote; members: readonly Member[] | null }): ReactNode {
  if (place.kind === 'agent') return <AgentSubtitle agent={place.agent} note={note} members={members} />;
  return members === null ? <SubtitlePending kind="store" /> : <SubtitleLine text={changeLine(note, members, Date.now(), isShared(place))} />;
}

interface ActionProps extends Pick<LoadedProps, 'place' | 'note' | 'taken'> {
  edit: NoteEdit;
  data: MemoryNoteDetail | undefined;
  failed: boolean;
}

function actionOf({ place, note, taken, edit, data, failed }: ActionProps): ReactNode {
  if (!isAdmin() || note.deleted || failed) return undefined;
  return data === undefined ? <NoteActionsPending /> : <NoteActions place={place} note={note} taken={taken} edit={edit} />;
}

function Loaded({ place, path, note, taken, members }: LoadedProps): ReactNode {
  const { data, error, refetch } = useMemoryNoteQuery(place, note.id);
  const edit = useNoteEdit(place, data);
  const admin = isAdmin();
  const failed = isFailed(data, error);
  const ready = data !== undefined && members !== null;
  return (
    <NoteFrame place={place} trail={noteTrail(place, path)} title={noteTitle(path)} subtitle={<NoteSubtitle place={place} note={note} members={members} />} action={actionOf({ place, note, taken, edit, data, failed })}>
      {failed ? <ErrorState title="Could not read the note" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /> : null}
      {!failed && !ready ? <BodyPending place={place} admin={admin} deleted={note.deleted} /> : null}
      {ready ? <NoteBody place={place} path={path} detail={data} members={members} edit={edit} admin={admin} /> : null}
    </NoteFrame>
  );
}

export function NotePending({ place, path }: PageProps): ReactNode {
  const admin = isAdmin();
  return (
    <NoteFrame place={place} trail={noteTrail(place, path)} title={noteTitle(path)} subtitle={<SubtitlePending kind={place.kind} />} action={admin ? <NoteActionsPending /> : undefined}>
      <BodyPending place={place} admin={admin} deleted={false} />
    </NoteFrame>
  );
}

export function MemoryNotePage({ place, path }: PageProps): ReactNode {
  const list = useNoteListQuery(place);
  const members = useMembers();
  if (list.data === undefined) return <NotePending place={place} path={path} />;
  const note = noteAtPath(list.data, path);
  if (note === null)
    return (
      <NoteFrame place={place} trail={noteTrail(place, path)} title={noteTitle(path)}>
        <StateBlock icon="documentText" title="This note is gone" text={placeWords(place).gone} action={{ label: 'Back to Notes', onPress: () => { go(placeTarget(place, folderOf(path))); } }} />
      </NoteFrame>
    );
  const taken = list.data.notes.filter((row) => !row.deleted).map((row) => row.path);
  return <Loaded key={note.id} place={place} path={path} note={note} taken={taken} members={members} />;
}
