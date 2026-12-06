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
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { MarkdownBlock } from '../MarkdownBlock.js';
import { noteLink, noteTitle } from '../memory-tree.js';
import { TextEditor } from '../TextEditor.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups } from '../ui/Group.js';
import { RowsSkeleton, SkeletonLine } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { memoryCrumbs } from './MemoryFolders.js';
import { NoteActions } from './NoteActions.js';
import { NoteVersions } from './NoteVersions.js';
import { useMembers } from './members.js';
import { useNoteEdit, type NoteEdit } from './note-edit.js';
import { changeLine, folderOf, movedTarget, noteAtPath } from '../../lib/agent-memory.js';
import { useAgentMemoryQuery, useMemoryNoteQuery, useMemoryUsageQuery } from '../../lib/memory-queries.js';
import { NOTE_READS_DAYS, readsLine } from '../../lib/memory-usage.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';

const NOTE_LINE = 26;
const LINE_PENDING = 200;
const MEMBER_NOTE = 'Only an admin of the organization can change notes. You can read them and their versions.';
const CONFLICT = 'The agent or another admin changed this note while you were editing it. Reload to see their version: your changes here are dropped.';

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

interface PageProps {
  project: string;
  agent: string;
  path: string;
}

function trailOf(project: string, path: string): { label: string; href?: string }[] {
  return memoryCrumbs(path, (at) => routeHash(movedTarget(project, at))).slice(1).map((crumb, at, all) => (at === all.length - 1 ? { label: crumb.label } : crumb));
}

function Conflict({ edit }: { edit: NoteEdit }): ReactNode {
  return (
    <Column gap={8}>
      <Text size="md" color="danger">{CONFLICT}</Text>
      <Row>
        <Button size="md" color="secondary" label="Reload" loading={edit.busy} disabled={edit.busy} onPress={edit.reload} />
      </Row>
    </Column>
  );
}

function NoteText({ project, path, detail, edit }: { project: string; path: string; detail: MemoryNoteDetail; edit: NoteEdit }): ReactNode {
  if (edit.editing) return <TextEditor label="Text" name="memory-note" value={edit.draft} disabled={edit.busy} onChangeText={edit.change} />;
  if (detail.note.deleted || detail.text === null) return <StateBlock icon="documentText" title="This note was deleted" text="Its versions are below. An admin can bring one back." />;
  return (
    <MarkdownBlock
      text={detail.text}
      size={FONT_SIZE.md}
      lineHeight={NOTE_LINE}
      resolveLink={(href) => {
        const linked = noteLink(path, href);
        return linked === null ? null : routeHash(movedTarget(project, linked));
      }}
    />
  );
}

interface LoadedProps extends PageProps {
  note: MemoryNote;
  taken: readonly string[];
  members: readonly Member[] | null;
}

interface BodyProps {
  project: string;
  agent: string;
  path: string;
  detail: MemoryNoteDetail;
  members: readonly Member[];
  edit: NoteEdit;
  admin: boolean;
}

function NoteBody({ project, agent, path, detail, members, edit, admin }: BodyProps): ReactNode {
  return (
    <Groups>
      {admin ? null : <Text size="md" color="secondary">{MEMBER_NOTE}</Text>}
      {edit.conflict ? <Conflict edit={edit} /> : null}
      {edit.error === null ? null : <Text size="md" color="danger">{edit.error}</Text>}
      <NoteText project={project} path={path} detail={detail} edit={edit} />
      <NoteVersions agent={agent} detail={detail} members={members} admin={admin} />
    </Groups>
  );
}

const isFailed = (data: MemoryNoteDetail | undefined, error: Error | null): boolean => data === undefined && error !== null;

function noteReadsLine(note: MemoryNote, usage: MemoryActivity | undefined): string | null {
  if (note.deleted || usage === undefined) return null;
  const counted = usage.notes.find((row) => row.id === note.id) ?? { id: note.id, reads: 0, lastReadAt: null, addedAt: note.updatedAt };
  return readsLine(counted, usage.days);
}

function useSubtitle(agent: string, note: MemoryNote, members: readonly Member[] | null): ReactNode {
  const usage = useMemoryUsageQuery(agent, NOTE_READS_DAYS);
  if (members === null || (usage.data === undefined && usage.error === null)) return <SkeletonLine width={LINE_PENDING} />;
  return [changeLine(note, members), noteReadsLine(note, usage.data)].filter((part) => part !== null).join(' · ');
}

function Loaded({ project, agent, path, note, taken, members }: LoadedProps): ReactNode {
  const { data, error, refetch } = useMemoryNoteQuery(agent, note.id);
  const edit = useNoteEdit(agent, data);
  const admin = isAdmin();
  const subtitle = useSubtitle(agent, note, members);
  const editable = admin && !note.deleted && data !== undefined;
  const action = editable ? <NoteActions project={project} agent={agent} note={note} taken={taken} edit={edit} /> : undefined;
  const failed = isFailed(data, error);
  const ready = data !== undefined && members !== null;
  return (
    <AgentDeepPage project={project} tab="memory" trail={trailOf(project, path)} title={noteTitle(path)} subtitle={subtitle} action={action}>
      {failed ? <ErrorState title="Could not read the note" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} /> : null}
      {!failed && !ready ? <RowsSkeleton rows={3} leading={false} trailing={false} /> : null}
      {ready ? <NoteBody project={project} agent={agent} path={path} detail={data} members={members} edit={edit} admin={admin} /> : null}
    </AgentDeepPage>
  );
}

export function MemoryNotePage({ project, agent, path }: PageProps): ReactNode {
  const memory = useAgentMemoryQuery(agent);
  const members = useMembers();
  const note = memory.data === undefined ? null : noteAtPath(memory.data, path);
  if (memory.data === undefined)
    return (
      <AgentDeepPage project={project} tab="memory" trail={trailOf(project, path)} title={noteTitle(path)}>
        <RowsSkeleton rows={3} leading={false} trailing={false} />
      </AgentDeepPage>
    );
  if (note === null)
    return (
      <AgentDeepPage project={project} tab="memory" trail={trailOf(project, path)} title={noteTitle(path)}>
        <StateBlock icon="documentText" title="This note is gone" text="The agent moved it, or it was never there." action={{ label: 'Back to Notes', onPress: () => { go(movedTarget(project, folderOf(path))); } }} />
      </AgentDeepPage>
    );
  const taken = memory.data.notes.filter((row) => !row.deleted).map((row) => row.path);
  return <Loaded key={note.id} project={project} agent={agent} path={path} note={note} taken={taken} members={members} />;
}
