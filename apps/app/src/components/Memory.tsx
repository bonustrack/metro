import { type ReactNode, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { FONT_SIZE } from '@stage-labs/kit/tokens';
import { deleteMemoryFile } from '@metro-labs/client/api/claude';
import { whenLabel } from '@metro-labs/client/api/when';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import { type Selection } from '@metro-labs/client/selection';
import { Crumbs } from './FolderBrowser.js';
import { DeleteMenu } from './DeleteMenu.js';
import { MarkdownBlock } from './MarkdownBlock.js';
import { folderAt, memoryTree, noteLink, noteTitle, parentOf } from './memory-tree.js';
import { FolderRows, memoryCrumbs } from './memory/MemoryFolders.js';
import { MovedMemory } from './memory/MovedMemory.js';
import { Groups } from './ui/Group.js';
import { AgentDeepPage } from './agent/AgentDeepPage.js';
import { ErrorState } from './ui/ErrorState.js';
import { RowsSkeleton } from './ui/RowsSkeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { memoryHome } from '../lib/agent-memory.js';
import { useHomeProject } from '../lib/agent-hooks.js';
import { isNoteFile } from '../lib/agent-tabs.js';
import { useAgentMemoryQuery } from '../lib/memory-queries.js';
import { go } from '../lib/nav.js';
import { queryError, refresh, useMemoryFileQuery, useMemoryQuery } from '../lib/queries.js';
import { useDocumentTitle } from '../lib/title.js';

const NOTE_LINE = 26;
const EMPTY = 'The agent writes notes here as it learns about you and your work.';
const NONE = 'No Claude Code memory on this box yet. It fills in as Claude works.';

const target = (project: string, claudeProject: string, path: string): Selection => ({ kind: 'memory', project, claudeProject, file: path === '' ? null : path });

function FolderView({ project, claudeProject, path }: { project: string; claudeProject: string; path: string }): ReactNode {
  const { data, error, refetch } = useMemoryQuery(claudeProject);
  const tree = useMemo(() => memoryTree(data?.files ?? []), [data]);
  if (data === undefined)
    return error === null ? <RowsSkeleton rows={4} trailing={false} /> : <ErrorState title="Could not read the notes" text={queryError(error, 'The agent did not answer.')} onRetry={refetch} />;
  if (data.files.length === 0) return <StateBlock icon="documentText" title="No notes yet" text={EMPTY} />;
  const folder = folderAt(tree, path);
  if (folder === null) return <StateBlock icon="folder" title="That folder is gone" text="The agent moved or removed it." />;
  return (
    <Groups>
      <FolderRows folder={folder} hrefOf={(at) => routeHash(target(project, claudeProject, at))} />
    </Groups>
  );
}

function DeleteNote({ project, claudeProject, file }: { project: string; claudeProject: string; file: string }): ReactNode {
  const client = useQueryClient();
  return (
    <DeleteMenu
      label={`Actions for ${noteTitle(file)}`}
      action="Delete note"
      title="Delete this note?"
      name={noteTitle(file)}
      lines={[`“${noteTitle(file)}” is removed. The agent writes a new one if it learns the same thing again.`]}
      failure="Could not delete the note."
      run={async () => {
        await deleteMemoryFile(claudeProject, file);
        await refresh(client, ['memory', claudeProject]);
      }}
      onDone={() => {
        go(target(project, claudeProject, parentOf(file)));
      }}
    />
  );
}

function NoteView({ project, claudeProject, file }: { project: string; claudeProject: string; file: string }): ReactNode {
  const { data, error, refetch } = useMemoryFileQuery(claudeProject, file);
  const listing = useMemoryQuery(claudeProject);
  const changed = listing.data?.files.find((f) => f.name === file)?.modifiedAt ?? '';
  const trail = memoryCrumbs(file, (at) => routeHash(target(project, claudeProject, at))).slice(1).map((crumb, at, all) => (at === all.length - 1 ? { label: crumb.label } : crumb));
  return (
    <AgentDeepPage
      project={project}
      tab="memory"
      trail={trail}
      title={noteTitle(file)}
      subtitle={changed === '' ? undefined : `Updated ${whenLabel(changed)}`}
      action={<DeleteNote project={project} claudeProject={claudeProject} file={file} />}
    >
      {data === undefined ? (
        error === null ? <RowsSkeleton rows={3} leading={false} trailing={false} /> : <ErrorState title="Could not read the note" text={queryError(error, 'The agent did not answer.')} onRetry={refetch} />
      ) : (
        <MarkdownBlock
          text={data}
          size={FONT_SIZE.md}
          lineHeight={NOTE_LINE}
          resolveLink={(href) => {
            const linked = noteLink(file, href);
            return linked === null ? null : routeHash(target(project, claudeProject, linked));
          }}
        />
      )}
    </AgentDeepPage>
  );
}

interface MemoryProps {
  project: string;
  claudeProject: string | null;
  file: string | null;
}

function BoxMemory({ project, claudeProject, file }: MemoryProps): ReactNode {
  const home = useHomeProject();
  const picked = claudeProject ?? home.project;
  if (picked === null) {
    const empty = home.loading ? <RowsSkeleton rows={4} trailing={false} /> : <StateBlock icon="documentText" title="No notes yet" text={NONE} />;
    return isNoteFile(file) ? <AgentDeepPage project={project} tab="memory" trail={[{ label: noteTitle(file) }]}>{empty}</AgentDeepPage> : empty;
  }
  if (isNoteFile(file)) return <NoteView project={project} claudeProject={picked} file={file} />;
  return (
    <Column gap={8}>
      <Crumbs crumbs={memoryCrumbs(file ?? '', (at) => routeHash(target(project, picked, at)))} />
      <FolderView project={project} claudeProject={picked} path={file ?? ''} />
    </Column>
  );
}

function Waiting({ project, file, children }: { project: string; file: string | null; children: ReactNode }): ReactNode {
  return isNoteFile(file) ? (
    <AgentDeepPage project={project} tab="memory" trail={[{ label: noteTitle(file) }]} title={noteTitle(file)}>
      {children}
    </AgentDeepPage>
  ) : (
    children
  );
}

function RoutedMemory({ agent, ...props }: MemoryProps & { agent: string }): ReactNode {
  const memory = useAgentMemoryQuery(agent);
  const home = memoryHome(memory.data, memory.error !== null);
  if (home === 'moved') return <MovedMemory project={props.project} agent={agent} file={props.file} />;
  if (home === 'box') return <BoxMemory {...props} />;
  const body = home === 'failed' ? <ErrorState title="Could not read the notes" text={queryError(memory.error, 'Metro did not answer.')} onRetry={memory.refetch} /> : <RowsSkeleton rows={4} trailing={false} />;
  return <Waiting project={props.project} file={props.file}>{body}</Waiting>;
}

export function Memory(props: MemoryProps): ReactNode {
  const server = currentServer();
  useDocumentTitle(isNoteFile(props.file) ? noteTitle(props.file) : 'Notes');
  if (server === null) return <Waiting project={props.project} file={props.file}><RowsSkeleton rows={4} trailing={false} /></Waiting>;
  return <RoutedMemory agent={server.id} {...props} />;
}
