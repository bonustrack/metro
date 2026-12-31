import { type ReactNode } from 'react';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { SkeletonBlock } from '../ui/Skeleton.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { PersonRow } from './PersonRow.js';
import { type Person } from '../../lib/sender-people.js';

interface WhoCanWriteProps {
  editing: boolean;
  note: string | undefined;
  error: string | null;
  people: Person[];
  busy: boolean;
  peopleNote?: string;
  pending?: (id: string) => boolean;
  onRestrict: () => void;
  onAnyone: () => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}

function Check({ on }: { on: boolean }): ReactNode {
  const palette = useKitPalette();
  return on ? <Icon name="check" size={ICON_SIZE.md} color={palette.link} /> : null;
}

export function WhoCanWrite({ editing, note, error, people, busy, peopleNote, pending, onRestrict, onAnyone, onRemove, onAdd }: WhoCanWriteProps): ReactNode {
  const palette = useKitPalette();
  return (
    <>
      <Group label="Who can write" note={note} error={editing ? null : error}>
        <Item title="Only these people" trailing={<Check on={editing} />} chevron={false} onPress={onRestrict} />
        <Item title="Anyone" trailing={<Check on={!editing} />} chevron={false} onPress={onAnyone} />
      </Group>
      {editing ? (
        <Group label="People" note={peopleNote} error={error}>
          {people.map((person) => pending?.(person.id) === true ? (
            <ItemSkeleton key={person.id} title={140} subtitle={100} leading={<SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />} />
          ) : (
            <PersonRow key={person.id} person={person} busy={busy} onRemove={() => { onRemove(person.id); }} />
          ))}
          <Item title="Add a person" leading={<Icon name="plus" size={ICON_SIZE.md} color={palette.link} />} chevron={false} onPress={onAdd} />
        </Group>
      ) : null}
    </>
  );
}
