import { type ReactNode, useMemo } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { AgentMemory } from '@metro-labs/client/api/agent-memory';
import { routeHash } from '@metro-labs/client/route';
import { Crumbs, EntryRow } from '../FolderBrowser.js';
import { folderAt, memoryTree, noteTitle } from '../memory-tree.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { FolderRows, memoryCrumbs, type HrefOf } from './MemoryFolders.js';
import { useMembers } from './members.js';
import { MemoryNotePage } from './MemoryNotePage.js';
import { changeLine, deletedNotes, folderOf, liveFiles, movedTarget, usageLine } from '../../lib/agent-memory.js';
import { isNoteFile } from '../../lib/agent-tabs.js';
import { useAgentMemoryQuery } from '../../lib/memory-queries.js';
import { storageWords } from '../../lib/skill-words.js';

const EMPTY = 'The agent writes notes here as it learns about you and your work.';
const DELETED_SHOWN = 50;
const DELETED_NOTE = 'Open one to read its versions. An admin can bring it back.';
const DELETED_MORE = `The ${String(DELETED_SHOWN)} deleted most recently. ${DELETED_NOTE}`;
const NOT_MOVED_NOTE = 'These notes stayed on the server when its memory moved to Metro.';

function DeletedGroup({ memory, hrefOf }: { memory: AgentMemory; hrefOf: HrefOf }): ReactNode {
  const members = useMembers();
  const gone = deletedNotes(memory.notes);
  if (gone.length === 0) return null;
  if (members === null)
    return (
      <Group label="Deleted notes">
        <RowsSkeleton rows={Math.min(gone.length, 3)} trailing={false} />
      </Group>
    );
  return (
    <Group label="Deleted notes" note={gone.length > DELETED_SHOWN ? DELETED_MORE : DELETED_NOTE}>
      {gone.slice(0, DELETED_SHOWN).map((note) => {
        const where = folderOf(note.path);
        return <EntryRow key={note.id} name={noteTitle(note.path)} detail={[where === '' ? null : where, changeLine(note, members)].filter((part) => part !== null).join(' · ')} folder={false} href={hrefOf(note.path)} />;
      })}
    </Group>
  );
}

function NotMovedGroup({ memory }: { memory: AgentMemory }): ReactNode {
  if (memory.notMoved.length === 0) return null;
  return (
    <Group label="Not moved" note={NOT_MOVED_NOTE}>
      {memory.notMoved.map((row, at) => (
        <Item key={`${String(at)}:${row.path}`} title={row.path} subtitle={`${storageWords(row.size)} · ${row.reason}`} subtitleTone="danger" chevron={false} />
      ))}
    </Group>
  );
}

function Usage({ memory }: { memory: AgentMemory }): ReactNode {
  if (memory.usage === null) return null;
  return (
    <Text size="sm" color="secondary">
      {usageLine(memory.usage)}
    </Text>
  );
}

function FolderBody({ memory, path, hrefOf }: { memory: AgentMemory; path: string; hrefOf: HrefOf }): ReactNode {
  const tree = useMemo(() => memoryTree(liveFiles(memory.notes)), [memory]);
  const folder = folderAt(tree, path);
  const root = path === '';
  if (folder === null) return <StateBlock icon="folder" title="That folder is gone" text="The agent moved or removed it." />;
  const empty = root && folder.count === 0;
  return (
    <Groups>
      {empty ? <StateBlock icon="documentText" title="No notes yet" text={EMPTY} /> : <FolderRows folder={folder} hrefOf={hrefOf} />}
      {root ? <DeletedGroup memory={memory} hrefOf={hrefOf} /> : null}
      {root ? <NotMovedGroup memory={memory} /> : null}
      {root ? <Usage memory={memory} /> : null}
    </Groups>
  );
}

function MovedFolder({ project, agent, path }: { project: string; agent: string; path: string }): ReactNode {
  const { data } = useAgentMemoryQuery(agent);
  const hrefOf: HrefOf = (at) => routeHash(movedTarget(project, at));
  return (
    <Column gap={8}>
      <Crumbs crumbs={memoryCrumbs(path, hrefOf)} />
      {data === undefined ? <RowsSkeleton rows={4} trailing={false} /> : <FolderBody memory={data} path={path} hrefOf={hrefOf} />}
    </Column>
  );
}

export function MovedMemory({ project, agent, file }: { project: string; agent: string; file: string | null }): ReactNode {
  if (isNoteFile(file)) return <MemoryNotePage project={project} agent={agent} path={file} />;
  return <MovedFolder project={project} agent={agent} path={file ?? ''} />;
}
