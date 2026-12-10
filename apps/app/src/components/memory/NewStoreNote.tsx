import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import type { NoteList } from '@metro-labs/client/api/agent-memory';
import type { MemoryStore } from '@metro-labs/client/api/memory-stores';
import { activeAccount } from '@metro-labs/client/auth/account';
import { FormField } from '../FormField.js';
import { TextEditor } from '../TextEditor.js';
import { Actions } from '../ui/Actions.js';
import { Groups } from '../ui/Group.js';
import { PageHeader } from '../ui/PageHeader.js';
import { StateBlock } from '../ui/StateBlock.js';
import { storeCrumbs } from './NoteFrame.js';
import { StoreFailed, StoreGone, useStoreState } from './StoreState.js';
import { newNoteProblem } from '../../lib/agent-memory.js';
import { placeCalls, storePlace, storeTarget } from '../../lib/memory-place.js';
import { refreshMemory } from '../../lib/memory-queries.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { queryError } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const TITLE = 'New note';
const LEAD = 'Every agent that has this collection can read it. Folders are made as needed.';
const PATH_INPUT = { autoCapitalize: 'none', autoCorrect: false, autoComplete: 'off', spellCheck: false } as const;

interface Ready {
  store: MemoryStore;
  list: NoteList;
}

function Frame({ id, name, children }: { id: string; name: string; children: ReactNode }): ReactNode {
  const crumbs = storeCrumbs(id, name, [{ label: TITLE }]);
  return (
    <Groups>
      <PageHeader crumbs={crumbs} title={TITLE} subtitle={LEAD} />
      {children}
    </Groups>
  );
}

function NoteForm({ id, ready }: { id: string; ready: Ready | null }): ReactNode {
  const client = useQueryClient();
  const [path, setPath] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = (): void => { go(storeTarget(id, '')); };
  const create = (): void => {
    if (busy || ready === null) return;
    const problem = newNoteProblem(path, ready.list.notes.filter((note) => !note.deleted).map((note) => note.path));
    if (problem !== null) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    placeCalls(storePlace(ready.store.id, ready.store.name))
      .create(path.trim(), text)
      .then(async (made) => {
        await refreshMemory(client);
        go(storeTarget(id, made.path));
      })
      .catch((err: unknown) => {
        setError(queryError(err, 'Could not add the note.'));
        setBusy(false);
      });
  };
  const locked = busy || ready === null;
  return (
    <Column gap={16}>
      <FormField label="Path" name="memory-note-path" value={path} placeholder="people/less.md" disabled={locked} onChangeText={setPath} inputProps={PATH_INPUT} />
      <TextEditor label="Text" name="memory-note-text" value={text} disabled={locked} onChangeText={setText} />
      <Actions error={error} cancel={{ onPress: back, disabled: busy }} main={{ label: busy ? 'Adding…' : 'Add note', busy, disabled: ready === null || path.trim() === '', onPress: create }} />
    </Column>
  );
}

function AdminOnly({ id }: { id: string }): ReactNode {
  return <StateBlock icon="documentText" title="Only an admin adds notes here" text="Agents that have this collection write their notes themselves." action={{ label: 'Back to the notes', onPress: () => { go(storeTarget(id, '')); } }} />;
}

function Body({ id }: { id: string }): ReactNode {
  const state = useStoreState(id);
  useDocumentTitle(TITLE);
  if (state.kind === 'gone') return <StoreGone />;
  if (state.kind === 'failed') return <StoreFailed state={state} />;
  const ready = state.kind === 'ready' ? { store: state.store, list: state.list } : null;
  return (
    <Frame id={id} name={ready?.store.name ?? ''}>
      {activeAccount()?.role === 'admin' ? <NoteForm id={id} ready={ready} /> : <AdminOnly id={id} />}
    </Frame>
  );
}

export function NewStoreNote({ id }: { id: string }): ReactNode {
  const scope = useConnectorScope();
  return <Body key={`${String(scope)}:${id}`} id={id} />;
}
