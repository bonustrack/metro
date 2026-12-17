import { useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { DropdownMenuSeparator } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { tagKey } from '@metro-labs/core/chat-tags';
import { Dropdown, type MenuSide } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { PickerFrame, PickLoading, PickNote, PickRow, RowText } from './PickerParts.js';
import { useTagOptionsQuery } from '../../lib/chat-queries.js';
import { tagSearch, type TagSearch } from '../../lib/chat-tags.js';
import { queryError } from '../../lib/queries.js';

const BUTTON_HEIGHT = 38;
const VALUE_MAX = 150;
const PICKER_WIDTH = 300;
const CREATE_ICON = 14;

const styles = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', gap: 4, height: BUTTON_HEIGHT, paddingHorizontal: 10, borderRadius: BUTTON_HEIGHT / 2, flexShrink: 1, minWidth: 0 },
  value: { maxWidth: VALUE_MAX, flexShrink: 1, minWidth: 0 },
});

function ClearRow({ onClear }: { onClear: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <>
      <DropdownMenuSeparator />
      <PickRow label="Clear project" checked={false} role="button" onPress={onClear}>
        <Icon name="close" size={ICON_SIZE.sm} color={palette.text} />
        <RowText text="Clear project" />
      </PickRow>
    </>
  );
}

function CreateRow({ typed, onPress }: { typed: string; onPress: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <PickRow label={`Create project ${typed}`} checked={false} role="button" onPress={onPress}>
      <Icon name="plus" size={CREATE_ICON} color={palette.text} />
      <RowText text={`Create "${typed}"`} />
    </PickRow>
  );
}

function ProjectRows({ found, value, onPick }: { found: TagSearch; value: string | null; onPick: (next: string | null) => void }): ReactNode {
  const picked = (name: string): boolean => value !== null && tagKey(value) === tagKey(name);
  return found.shown.map((name) => (
    <PickRow key={tagKey(name)} label={name} checked={picked(name)} role="radio" onPress={() => { onPick(picked(name) ? null : name); }}>
      <RowText text={name} />
    </PickRow>
  ));
}

function ListState({ empty }: { empty: boolean }): ReactNode {
  const options = useTagOptionsQuery();
  if (options.data !== undefined) return empty ? <PickNote text="Type to create a project." /> : null;
  if (options.isError) return <PickNote danger text={`Could not read the organization's list. ${queryError(options.error, 'Metro did not answer.')}`} />;
  return <PickLoading />;
}

interface ProjectMenuProps {
  value: string | null;
  side: MenuSide;
  room: number;
  onPick: (next: string | null) => void;
}

function ProjectMenu({ value, side, room, onPick }: ProjectMenuProps): ReactNode {
  const options = useTagOptionsQuery();
  const [query, setQuery] = useState('');
  const found = tagSearch(query, options.data?.projects ?? [], value === null ? [] : [value]);
  const submit = (): void => {
    const name = found.creatable ? found.typed : found.exact;
    if (name !== null) onPick(name);
  };
  return (
    <PickerFrame name="new-chat-project-search" placeholder="Search or create" query={query} onQuery={setQuery} onSubmit={submit} side={side} room={room} width={PICKER_WIDTH}
      footer={value === null ? null : <ClearRow onClear={() => { onPick(null); }} />}>
      <ProjectRows found={found} value={value} onPick={onPick} />
      {found.creatable ? <CreateRow typed={found.typed} onPress={submit} /> : null}
      <ListState empty={found.shown.length === 0 && !found.creatable} />
    </PickerFrame>
  );
}

export function NewChatProject({ value, onChange }: { value: string | null; onChange: (next: string | null) => void }): ReactNode {
  const palette = useKitPalette();
  useTagOptionsQuery();
  const menu = (close: () => void, room: number, side: MenuSide): ReactNode => <ProjectMenu value={value} side={side} room={room} onPick={(next) => { onChange(next); close(); }} />;
  const tone = (lit: boolean): string => (lit ? palette.link : value === null ? palette.sub : palette.text);
  return (
    <Row align="center">
      <Dropdown label={value === null ? 'Project' : `Project: ${value}`} align="start" style={styles.button} menu={menu}>
        {(lit: boolean) => (
          <>
            <Text size="md" color={lit ? 'link' : value === null ? 'secondary' : undefined} numberOfLines={1} style={styles.value}>{value ?? 'Project'}</Text>
            <Icon name="chevronDown" size={ICON_SIZE.sm} color={tone(lit)} />
          </>
        )}
      </Dropdown>
    </Row>
  );
}
