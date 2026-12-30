import { type ReactNode, useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { fontName, fontSize } from '@stage-labs/kit/tokens';
import { Icon } from '../Icon.js';
import { hideRailTip, underTip } from '../shell/RailTip.js';
import { useHover } from '../ui/hover.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { COLUMN_PADDING, ColumnFrame, HEADER_PADDING } from './ColumnFrame.js';
import { titleEdit, titleNote, titleReady, type TitleCommit } from '../../lib/board-edits.js';
import type { BoardColumn } from '../../lib/chat-board.js';

export const TITLE_SIZE = 'md';
export const TITLE_LINE = 24;
const NUDGE = 4;

const styles = StyleSheet.create({
  input: { flex: 1, minWidth: 0, minHeight: TITLE_LINE, marginLeft: -NUDGE, paddingHorizontal: NUDGE, paddingVertical: 1, borderWidth: 0, fontSize: fontSize(TITLE_SIZE), fontFamily: fontName.head },
  add: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});

type Columns = readonly BoardColumn[];

interface TitleEditing {
  name: string;
  tried: boolean;
  setName: (name: string) => void;
  finish: (via: TitleCommit) => void;
  close: () => void;
}

function useTitleEdit(columns: Columns, from: string | null, onSave: (name: string) => void, onClose: () => void): TitleEditing {
  const [name, setName] = useState(from ?? '');
  const [tried, setTried] = useState(false);
  const done = useRef(false);
  const close = (): void => {
    if (done.current) return;
    done.current = true;
    onClose();
  };
  const finish = (via: TitleCommit): void => {
    if (done.current) return;
    const edit = titleEdit(columns, from, name, via);
    if (edit.kind === 'stay') {
      setTried(true);
      return;
    }
    close();
    if (edit.kind === 'save') onSave(edit.name);
  };
  return { name, tried, setName, finish, close };
}

function TitleInput({ edit, label, placeholder }: { edit: TitleEditing; label: string; placeholder?: string }): ReactNode {
  const palette = useKitPalette();
  return (
    <TextField autoFocus autoSelect value={edit.name} placeholder={placeholder} onChangeText={edit.setName} onSubmit={() => { edit.finish('enter'); }} style={[styles.input, { color: palette.link, backgroundColor: palette.inputBg }]}
      inputProps={{
        accessibilityLabel: label,
        blurOnSubmit: false,
        onBlur: () => { edit.finish('blur'); },
        onKeyPress: (event) => { if (event.nativeEvent.key === 'Escape') edit.close(); },
      }} />
  );
}

function TitleNote({ note }: { note: string | null }): ReactNode {
  return note === null ? null : <Column padding={{ left: NUDGE, right: COLUMN_PADDING }}><Text size="xs" color="secondary">{note}</Text></Column>;
}

interface RenameTitleProps {
  columns: Columns;
  from: string;
  count: number;
  onRename: (to: string) => void;
  onClose: () => void;
}

export function RenameTitle({ columns, from, count, onRename, onClose }: RenameTitleProps): ReactNode {
  const edit = useTitleEdit(columns, from, onRename, onClose);
  return (
    <>
      <Row align="center" gap={8} padding={HEADER_PADDING}>
        <TitleInput edit={edit} label="Column name" />
        <Badge label={String(count)} color="secondary" variant="soft" />
      </Row>
      <TitleNote note={titleNote(columns, from, edit.name, edit.tried)} />
    </>
  );
}

function CancelDraft({ onClose }: { onClose: () => void }): ReactNode {
  const palette = useKitPalette();
  const [hovered, hover] = useHover();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={8} onPressIn={onClose} onPress={onClose} {...hover}>
      <Icon name="close" size={ICON_SIZE.sm} color={hovered ? palette.link : palette.sub} />
    </Pressable>
  );
}

function DraftColumn({ columns, onAdd, onClose }: { columns: Columns; onAdd: (name: string) => void; onClose: () => void }): ReactNode {
  const edit = useTitleEdit(columns, null, onAdd, onClose);
  return (
    <ColumnFrame>
      <Row align="center" padding={{ ...HEADER_PADDING, right: COLUMN_PADDING }}>
        <TitleInput edit={edit} label="Column name" placeholder="Column name" />
      </Row>
      <TitleNote note={titleNote(columns, null, edit.name, edit.tried)} />
      <Row align="center" gap={12} padding={{ right: COLUMN_PADDING }}>
        <Button label="Add column" size="sm" color="primary" disabled={!titleReady(columns, null, edit.name)} onPress={() => { edit.finish('enter'); }} />
        <CancelDraft onClose={edit.close} />
      </Row>
    </ColumnFrame>
  );
}

export function AddColumn({ columns, onAdd, onOpen }: { columns: Columns; onAdd: (name: string) => void; onOpen: () => void }): ReactNode {
  const palette = useKitPalette();
  const [drafting, setDrafting] = useState(false);
  const [hovered, hover] = useHover();
  if (drafting) return <DraftColumn columns={columns} onAdd={onAdd} onClose={() => { setDrafting(false); }} />;
  const tip = underTip('Add column');
  const lit = hovered ? palette.link : palette.sub;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Add column" style={StyleSheet.flatten([styles.add, { borderColor: hovered ? palette.link : palette.border }])}
      onPress={() => { hideRailTip(); hover.onHoverOut(); onOpen(); setDrafting(true); }}
      onHoverIn={(event) => { hover.onHoverIn(); tip.onHoverIn(event); }} onHoverOut={() => { hover.onHoverOut(); tip.onHoverOut(); }}>
      <Icon name="plus" size={ICON_SIZE.md} color={lit} />
    </Pressable>
  );
}
