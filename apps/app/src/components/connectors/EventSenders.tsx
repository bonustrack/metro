import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { EVERYONE } from '@metro-labs/client/api/connector-events';
import { setConnectorAgentEvents, type OrgConnector } from '@metro-labs/client/api/org-connectors';
import { NameModal } from '../NameModal.js';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { WhoCanWrite } from './WhoCanWrite.js';
import { sendersShown, unnamedNote, type EventRow } from '../../lib/connector-events.js';
import { refreshOrgConnectors, useConnectorPeople } from '../../lib/org-connector-queries.js';
import { queryError } from '../../lib/queries.js';
import { entriesOf, isDomain, senderPeople, withPerson, withoutPerson } from '../../lib/sender-people.js';

const DUPLICATE = 'This person is already in the list.';
const SAVE_FAILED = 'Could not save who can write.';
const HOW = 'Type their id as the connector names it, such as an email address, or @company.com for everyone at that company.';

interface SendersProps {
  connector: OrgConnector;
  agentId: string;
  name: string;
  admin: boolean;
  rows: readonly EventRow[];
  senders: string[];
}

function whoNote(anyone: boolean, empty: boolean, name: string): string {
  if (anyone) return `Events from anyone reach ${name}.`;
  return empty ? 'Nobody can write yet. Add a person, or choose Anyone.' : `Events from anyone else are dropped before they reach ${name}.`;
}

export function EventSenders({ connector, agentId, name, admin, rows, senders }: SendersProps): ReactNode {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const entries = entriesOf(senders);
  const shown = sendersShown(rows, senders);
  const cards = useConnectorPeople(connector.id, agentId, shown ? entries.filter((entry) => !isDomain(entry)) : []);
  const save = async (next: string[]): Promise<void> => {
    setBusy(true);
    try {
      await setConnectorAgentEvents(connector.id, agentId, { senders: next });
      await refreshOrgConnectors(client);
    } finally {
      setBusy(false);
    }
  };
  const opening = useConfirm(() => save([EVERYONE]), SAVE_FAILED);
  if (!shown) return null;
  const anyone = senders.includes(EVERYONE);
  const people = senderPeople(senders, cards.data ?? []);
  const pending = (id: string): boolean => !isDomain(id) && (cards.isLoading || (cards.isPlaceholderData && !(cards.data ?? []).some((card) => card.id === id)));
  const note = whoNote(anyone, entries.length === 0, name);
  if (!admin)
    return (
      <Group label="Who can write" note={people.length === 0 ? note : unnamedNote(rows, senders)}>
        {people.length === 0 ? <Item title={anyone ? 'Anyone' : 'Nobody'} /> : people.map((person) => (pending(person.id) ? <ItemSkeleton key={person.id} title={140} subtitle={100} /> : <Item key={person.id} title={person.title} subtitle={person.subtitle ?? undefined} />))}
      </Group>
    );
  const quietly = (next: string[]): void => {
    if (busy) return;
    setError(null);
    save(next).catch((err: unknown) => { setError(queryError(err, SAVE_FAILED)); });
  };
  const add = async (raw: string): Promise<void> => {
    const next = withPerson(entries, raw);
    if (next === null) throw new Error(DUPLICATE);
    await save(next);
  };
  return (
    <>
      <WhoCanWrite
        editing={!anyone}
        note={note}
        error={error}
        people={people}
        pending={pending}
        busy={busy}
        peopleNote={unnamedNote(rows, senders)}
        onRestrict={() => { if (anyone) quietly([]); }}
        onAnyone={() => { if (!anyone && !busy) opening.show(); }}
        onRemove={(id) => { quietly(withoutPerson(entries, id)); }}
        onAdd={() => { setError(null); setAdding(true); }}
      />
      <ConfirmDialog
        confirming={opening}
        title="Let anyone write?"
        lines={[`Anyone who can reach ${connector.name} will be able to write to ${name}, even people you do not know.`, ...(entries.length === 0 ? [] : ['The list of people is removed.'])]}
        action="Let anyone write"
      />
      {adding ? <NameModal title="Add a person" action="Add" field="Their id" placeholder="Email address, or @company.com" text={HOW} failure={SAVE_FAILED} open onClose={() => { setAdding(false); }} onSubmit={add} /> : null}
    </>
  );
}
