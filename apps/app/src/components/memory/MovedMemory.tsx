import { type ReactNode, useMemo, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Text } from '@stage-labs/kit/react-native/text';
import type { AgentMemory, MemoryNote, MemoryUsage } from '@metro-labs/client/api/agent-memory';
import type { MemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { Member } from '@metro-labs/client/api/organization';
import type { UsageDays } from '@metro-labs/client/api/skill-usage';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { EntryRow } from '../FolderBrowser.js';
import { folderAt, memoryTree, noteTitle } from '../memory-tree.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { StateBlock } from '../ui/StateBlock.js';
import { FolderFrame, FolderRows, FolderRowsSkeleton, type HrefOf } from './MemoryFolders.js';
import { MemoryNotePage, NotePending } from './MemoryNotePage.js';
import { MemoryUsageSection } from './MemoryUsage.js';
import { AgentCollections } from './Collections.js';
import { changeLine, deletedNotes, folderOf, liveFiles, movedTarget, usageLine } from '../../lib/agent-memory.js';
import { isNoteFile } from '../../lib/agent-tabs.js';
import { useMembers } from '../../lib/members.js';
import { agentPlace } from '../../lib/memory-place.js';
import { useAgentMemoryQuery, useMemoryStoresQuery, useMemoryUsageQuery } from '../../lib/memory-queries.js';
import { isPending } from '../../lib/memory-stores.js';
import { NOTE_READS_DAYS } from '../../lib/memory-usage.js';
import { go } from '../../lib/nav.js';
import { storageWords } from '../../lib/skill-words.js';

const EMPTY = 'The agent writes notes here as it learns about you and your work.';
const REMOTE_EMPTY = 'Notes show here once an app writes them with an access key that has Memory.';
const DELETED_SHOWN = 50;
const DELETED_NOTE = 'Open one to read its versions. An admin can bring it back.';
const DELETED_MORE = `The ${String(DELETED_SHOWN)} deleted most recently. ${DELETED_NOTE}`;
const NOT_MOVED_NOTE = 'These notes stayed on the server when its memory moved to Metro.';

function deletedDetail(note: MemoryNote, members: readonly Member[] | null, shared: boolean): string | null {
  if (members === null) return null;
  const where = folderOf(note.path);
  return [where === '' ? null : where, changeLine(note, members, Date.now(), shared)].filter((part) => part !== null).join(' · ');
}

export function DeletedGroup({ notes, hrefOf, shared = false }: { notes: readonly MemoryNote[]; hrefOf: HrefOf; shared?: boolean }): ReactNode {
  const members = useMembers();
  const gone = deletedNotes(notes);
  if (gone.length === 0) return null;
  return (
    <Group label="Deleted notes" note={gone.length > DELETED_SHOWN ? DELETED_MORE : DELETED_NOTE}>
      {gone.slice(0, DELETED_SHOWN).map((note) => (
        <EntryRow key={note.id} name={noteTitle(note.path)} detail={deletedDetail(note, members, shared)} folder={false} href={hrefOf(note.path)} />
      ))}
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

export function UsageLine({ usage }: { usage: MemoryUsage | null }): ReactNode {
  if (usage === null) return null;
  return (
    <Text size="sm" color="secondary">
      {usageLine(usage)}
    </Text>
  );
}

interface FolderProps {
  project: string;
  agent: string;
  hrefOf: HrefOf;
  remote: boolean;
}

function NoNotes({ project, remote }: { project: string; remote: boolean }): ReactNode {
  if (!remote) return <StateBlock icon="documentText" title="No notes yet" text={EMPTY} />;
  const action = activeAccount()?.role === 'admin' ? { label: 'Create an access key', onPress: () => { go({ kind: 'access-keys', project }); } } : undefined;
  return <StateBlock icon="documentText" title="No notes yet" text={REMOTE_EMPTY} action={action} />;
}

function SubFolder({ agent, path, hrefOf }: Omit<FolderProps, 'project' | 'remote'> & { path: string }): ReactNode {
  const { data } = useAgentMemoryQuery(agent);
  const tree = useMemo(() => (data === undefined ? null : memoryTree(liveFiles(data.notes))), [data]);
  if (tree === null) return <FolderRowsSkeleton />;
  const folder = folderAt(tree, path);
  if (folder === null) return <StateBlock icon="folder" title="That folder is gone" text="The agent moved or removed it." />;
  return (
    <Groups>
      <FolderRows folder={folder} hrefOf={hrefOf} />
    </Groups>
  );
}

interface RootProps extends FolderProps {
  memory: AgentMemory;
  usage: UseQueryResult<MemoryActivity>;
  days: UsageDays;
  onDays: (days: UsageDays) => void;
}

function RootBody({ memory, usage, days, onDays, project, agent, hrefOf, remote }: RootProps): ReactNode {
  const tree = useMemo(() => memoryTree(liveFiles(memory.notes)), [memory]);
  return (
    <Groups>
      {tree.count === 0 ? <NoNotes project={project} remote={remote} /> : <FolderRows folder={tree} hrefOf={hrefOf} />}
      <AgentCollections agent={agent} />
      {memory.notes.length === 0 ? null : <MemoryUsageSection query={usage} notes={memory.notes} server={!remote} days={days} onDays={onDays} hrefOf={hrefOf} />}
      <DeletedGroup notes={memory.notes} hrefOf={hrefOf} />
      <NotMovedGroup memory={memory} />
      <UsageLine usage={memory.usage} />
    </Groups>
  );
}

function RootFolder(props: FolderProps): ReactNode {
  const [days, setDays] = useState<UsageDays>(NOTE_READS_DAYS);
  const memory = useAgentMemoryQuery(props.agent);
  const usage = useMemoryUsageQuery(props.agent, days);
  const stores = useMemoryStoresQuery();
  const data = memory.data;
  if (data === undefined || (data.notes.length > 0 && usage.data === undefined && usage.error === null) || isPending(stores)) return <FolderRowsSkeleton />;
  return <RootBody {...props} memory={data} usage={usage} days={days} onDays={setDays} />;
}

interface MemoryProps {
  project: string;
  agent: string;
  file: string | null;
  remote?: boolean;
}

const movedHref = (project: string): HrefOf => (at) => routeHash(movedTarget(project, at));

export function MovedMemory({ project, agent, file, remote = false }: MemoryProps): ReactNode {
  if (isNoteFile(file)) return <MemoryNotePage place={agentPlace(agent, project)} path={file} />;
  const path = file ?? '';
  const hrefOf = movedHref(project);
  return (
    <FolderFrame path={path} hrefOf={hrefOf}>
      {path === '' ? <RootFolder project={project} agent={agent} hrefOf={hrefOf} remote={remote} /> : <SubFolder agent={agent} path={path} hrefOf={hrefOf} />}
    </FolderFrame>
  );
}

export function MovedMemoryPending({ project, agent, file }: Omit<MemoryProps, 'remote'>): ReactNode {
  if (isNoteFile(file)) return <NotePending place={agentPlace(agent, project)} path={file} />;
  return (
    <FolderFrame path={file ?? ''} hrefOf={movedHref(project)}>
      <FolderRowsSkeleton />
    </FolderFrame>
  );
}
