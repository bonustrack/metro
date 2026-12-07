import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { changeMemoryStore, createMemoryStore, collectionPath, type MemoryStore } from '@metro-labs/client/api/memory-stores';
import { FormField } from '../FormField.js';
import { Modal, ModalText } from '../Modal.js';
import { Actions } from '../ui/Actions.js';
import { storeTarget } from '../../lib/memory-place.js';
import { refreshMemory } from '../../lib/memory-queries.js';
import { storeChange, storeFormProblem, type StoreForm } from '../../lib/memory-stores.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';
import { GROW } from '../../lib/style.js';

const PLAIN_INPUT = { autoCapitalize: 'none', autoCorrect: false, autoComplete: 'off', spellCheck: false } as const;
const NEW_TEXT = 'Name it after what the agents keep in it. You give it to agents next.';

interface Submit {
  busy: boolean;
  error: string | null;
  run: (job: () => Promise<void>) => void;
}

function useSubmit(onDone: () => void): Submit {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (job: () => Promise<void>): void => {
    if (busy) return;
    setBusy(true);
    setError(null);
    job()
      .then(onDone)
      .catch((err: unknown) => { setError(queryError(err, 'Metro could not save it.')); })
      .finally(() => { setBusy(false); });
  };
  return { busy, error, run };
}

const formOf = (store: MemoryStore | undefined): StoreForm => ({ name: store?.name ?? '', description: store?.description ?? '', slug: store?.slug ?? '' });

interface StoreFormModalProps {
  store?: MemoryStore;
  onClose: () => void;
}

export function StoreFormModal({ store, onClose }: StoreFormModalProps): ReactNode {
  const client = useQueryClient();
  const [form, setForm] = useState<StoreForm>(() => formOf(store));
  const submit = useSubmit(onClose);
  const editing = store !== undefined;
  const change = (key: keyof StoreForm) => (value: string): void => { setForm((now) => ({ ...now, [key]: value })); };
  const save = (): void => {
    const problem = storeFormProblem(form, editing);
    submit.run(async () => {
      if (problem !== null) throw new Error(problem);
      if (store === undefined) {
        const made = await createMemoryStore(form);
        await refreshMemory(client);
        go(storeTarget(made.id, ''));
        return;
      }
      const changed = storeChange(store, form);
      if (Object.keys(changed).length > 0) await changeMemoryStore(store.id, changed);
      await refreshMemory(client);
    });
  };
  const close = (): void => { if (!submit.busy) onClose(); };
  return (
    <Modal title={editing ? 'Edit collection' : 'New collection'} open onClose={close}>
      <Column gap={20}>
        <ModalText>{store === undefined ? NEW_TEXT : `${store.ownAgent === null ? 'Agents' : 'Other agents'} find its notes at ${collectionPath(form.slug.trim() || store.slug)}`}</ModalText>
        <FormField label="Name" name="memory-store-name" value={form.name} placeholder="Team handbook" disabled={submit.busy} onChangeText={change('name')} onSubmit={save} style={GROW} />
        <FormField label="Description" name="memory-store-description" value={form.description} placeholder="What agents find here, and when to read it" disabled={submit.busy} onChangeText={change('description')} onSubmit={save} style={GROW} />
        {editing ? <FormField label="Path name" name="memory-store-slug" value={form.slug} disabled={submit.busy} onChangeText={change('slug')} onSubmit={save} style={GROW} inputProps={PLAIN_INPUT} /> : null}
        <Actions error={submit.error} cancel={{ onPress: close, disabled: submit.busy }} main={{ label: editing ? 'Save' : 'Create', busy: submit.busy, disabled: form.name.trim() === '', onPress: save }} />
      </Column>
    </Modal>
  );
}
