import { type ReactNode } from 'react';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { noteTitle } from './memory-tree.js';
import { MovedMemory, MovedMemoryPending } from './memory/MovedMemory.js';
import { AgentDeepPage } from './agent/AgentDeepPage.js';
import { ErrorState } from './ui/ErrorState.js';
import { StateBlock, StateBlockSkeleton } from './ui/StateBlock.js';
import { memoryHome, notSetUp } from '../lib/agent-memory.js';
import { isNoteFile } from '../lib/agent-tabs.js';
import { useAgentMemoryQuery } from '../lib/memory-queries.js';
import { queryError, useClaudeSetupQuery } from '../lib/queries.js';
import { useDocumentTitle } from '../lib/title.js';
import { AgentCollections } from './memory/Collections.js';
import { NotShared } from './people/NotShared.js';
import { Groups } from './ui/Group.js';

const NOT_SET_UP = "Metro sets up this agent's memory once its server is linked to the organization and runs a recent version of Metro. Its notes show here then.";
const REMOTE_NOT_SET_UP = "Metro has not set up this agent's memory yet. Its notes show here then.";
const LEFT_ON_SERVER = "This server still keeps the agent's notes in its old memory folder, which never moved to Metro, so Metro has not set up its memory. Contact Metro support: the server needs Metro beta.350, which moves that folder, before a later version.";
const TITLE_PENDING = 112;

interface MemoryProps {
  project: string;
  file: string | null;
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

function NotSetUp(): ReactNode {
  const setup = useClaudeSetupQuery();
  const state = notSetUp(setup.data, setup.error !== null);
  if (state === 'pending') return <StateBlockSkeleton icon="documentText" title={TITLE_PENDING} sample={NOT_SET_UP} />;
  return state === 'held' ? (
    <StateBlock icon="documentText" title="Memory still on the server" text={LEFT_ON_SERVER} />
  ) : (
    <StateBlock icon="documentText" title="No memory yet" text={NOT_SET_UP} />
  );
}

function RoutedMemory({ agent, project, file, remote = false }: MemoryProps & { agent: string; remote?: boolean }): ReactNode {
  const memory = useAgentMemoryQuery(agent);
  const home = memoryHome(memory.data, memory.error !== null);
  if (home === 'moved') return <MovedMemory project={project} agent={agent} file={file} remote={remote} />;
  if (home === 'pending') return <MovedMemoryPending project={project} agent={agent} file={file} />;
  const body =
    home === 'hidden' ? (
      <Groups>
        <NotShared icon="documentText" />
        <AgentCollections agent={agent} hideEmpty />
      </Groups>
    ) : home === 'missing' ? (
      remote ? <StateBlock icon="documentText" title="No memory yet" text={REMOTE_NOT_SET_UP} /> : <NotSetUp />
    ) : (
      <ErrorState title="Could not read the notes" text={queryError(memory.error, 'Metro did not answer.')} onRetry={memory.refetch} />
    );
  return <Waiting project={project} file={file}>{body}</Waiting>;
}

export function Memory(props: MemoryProps): ReactNode {
  const server = currentServer();
  useDocumentTitle(isNoteFile(props.file) ? noteTitle(props.file) : 'Notes');
  if (server === null) return <MovedMemoryPending project={props.project} agent={props.project} file={props.file} />;
  return <RoutedMemory agent={server.id} {...props} />;
}

export function RemoteMemory({ agent, file }: { agent: string; file: string | null }): ReactNode {
  return <RoutedMemory agent={agent} project={agent} file={file} remote />;
}

export function RemoteMemoryNote({ agent, path }: { agent: string; path: string }): ReactNode {
  useDocumentTitle(noteTitle(path));
  return <RemoteMemory agent={agent} file={path} />;
}
