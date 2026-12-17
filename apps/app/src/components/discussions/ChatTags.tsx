import { useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type TextInput, type ViewStyle } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { withAlpha } from '@stage-labs/kit/badge';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Column } from '@stage-labs/kit/react-native/column';
import { DROPDOWN_MENU, DropdownMenuSeparator, useDropdownMenuText } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { SEARCH_INPUT_PROPS, TextField } from '@stage-labs/kit/react-native/text-field';
import { useKitPalette, type KitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Chat } from '@metro-labs/client/api/chats';
import { CHAT_LABELS_MAX, hasTag, tagKey, type ChatTagKind } from '@metro-labs/core/chat-tags';
import { Dropdown, type MenuSide } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { CountPill } from '../ui/CountPill.js';
import { useHover } from '../ui/hover.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { useFieldFocus } from './MenuParts.js';
import { changeChatTags, useTagOptionsQuery } from '../../lib/chat-queries.js';
import { pickedOf, sameTags, TAG_FIELDS, TAG_SECTIONS, tagChange, tagSearch, toggledTag, type TagSearch } from '../../lib/chat-tags.js';
import { logError } from '../../lib/log.js';
import { useIsTouch } from '../../lib/media.js';
import { queryError } from '../../lib/queries.js';
import { GROW, SHRINK } from '../../lib/style.js';

export const TAG_ICONS: Record<ChatTagKind, IconName> = { project: 'folder', status: 'circleDashed', label: 'tag' };
const PENDING: Record<ChatTagKind, number> = { project: 96, status: 64, label: 120 };
const SECTION_HEAD = 20;
const PICK_ROW = 40;
const SEARCH_ICON = 18;
const CREATE_ICON = 14;
const LOADING = [112, 76, 96];
const SEARCH_PROPS = { ...SEARCH_INPUT_PROPS, autoCapitalize: 'none', autoCorrect: false, returnKeyType: 'done' } as const;
const LIST_MAX = 320;
const MENU_MIN = 220;
const MENU_MAX = 400;

const styles = StyleSheet.create({
  caps: { textTransform: 'uppercase', letterSpacing: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, height: SECTION_HEAD },
  hidden: { opacity: 0 },
  chip: { height: 26, paddingLeft: 9, paddingRight: 9, gap: 4, maxWidth: '100%' },
  sheet: { width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', gap: DROPDOWN_MENU.itemGap, minHeight: PICK_ROW, paddingHorizontal: DROPDOWN_MENU.itemPadX, paddingVertical: DROPDOWN_MENU.itemPadY },
  body: { flexDirection: 'row', alignItems: 'center', gap: DROPDOWN_MENU.itemGap, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  check: { width: DROPDOWN_MENU.icon, flexShrink: 0 },
  list: { flexGrow: 0, flexShrink: 1, minHeight: 0, maxHeight: LIST_MAX },
});

function LabelChip({ label, background }: { label: string; background?: string }): ReactNode {
  const palette = useKitPalette();
  return <Badge label={label} size="lg" fontWeight="normal" color={palette.text} background={background ?? palette.border} truncate style={styles.chip} />;
}

function Note({ text, danger = false }: { text: string; danger?: boolean }): ReactNode {
  return (
    <Row padding={{ x: DROPDOWN_MENU.itemPadX, y: 10 }}>
      <Text size="xs" color={danger ? 'danger' : 'secondary'}>{text}</Text>
    </Row>
  );
}

function rowFrame(palette: KitPalette, lit: boolean, pressed: boolean): ViewStyle {
  const fill = pressed ? withAlpha(palette.link, DROPDOWN_MENU.pressedAlpha) : lit ? withAlpha(palette.link, DROPDOWN_MENU.hoverAlpha) : 'transparent';
  return StyleSheet.flatten([styles.row, { backgroundColor: fill }]);
}

interface PickRowProps {
  label: string;
  checked: boolean;
  role: 'radio' | 'checkbox' | 'button';
  onPress: () => void;
  children: ReactNode;
}

function PickRow({ label, checked, role, onPress, children }: PickRowProps): ReactNode {
  const palette = useKitPalette();
  const touch = useIsTouch();
  const [hovered, hover] = useHover();
  return (
    <Pressable accessibilityRole={role} accessibilityLabel={label} aria-checked={role === 'button' ? undefined : checked} tabIndex={-1} onPress={onPress} {...hover}
      style={({ pressed }) => rowFrame(palette, hovered && !touch, pressed)}>
      <View style={styles.body}>{children}</View>
      {checked ? <Icon name="check" size={DROPDOWN_MENU.icon} color={palette.link} /> : <View style={styles.check} />}
    </Pressable>
  );
}

function RowText({ text }: { text: string }): ReactNode {
  const menu = useDropdownMenuText();
  return <Text size={menu.size} truncate style={StyleSheet.flatten([menu.style, SHRINK])}>{text}</Text>;
}

function Loading(): ReactNode {
  return (
    <Skeleton>
      {LOADING.map((width) => (
        <View key={width} style={styles.row}>
          <SkeletonText size="sm" width={width} />
        </View>
      ))}
    </Skeleton>
  );
}

interface TagMenuProps {
  kind: ChatTagKind;
  draft: readonly string[];
  side: MenuSide;
  room: number;
  width: number;
  onPick: (name: string) => void;
}

interface RowsProps {
  kind: ChatTagKind;
  draft: readonly string[];
  found: TagSearch;
  loading: boolean;
  onPick: (name: string) => void;
  onSubmit: () => void;
}

function Rows({ kind, draft, found, loading, onPick, onSubmit }: RowsProps): ReactNode {
  const palette = useKitPalette();
  const noun = TAG_FIELDS[kind].noun;
  const multi = kind === 'label';
  return (
    <>
      {found.shown.map((name) => (
        <PickRow key={tagKey(name)} label={name} checked={hasTag(draft, name)} role={multi ? 'checkbox' : 'radio'} onPress={() => { onPick(name); }}>
          {multi ? <LabelChip label={name} background={palette.bg} /> : <RowText text={name} />}
        </PickRow>
      ))}
      {loading ? <Loading /> : null}
      {found.creatable ? (
        <PickRow label={`Create ${noun} ${found.typed}`} checked={false} role="button" onPress={onSubmit}>
          <Icon name="plus" size={CREATE_ICON} color={palette.text} />
          <RowText text={`Create "${found.typed}"`} />
        </PickRow>
      ) : null}
      {!loading && found.shown.length === 0 && !found.creatable ? <Note text={`Type to create a ${noun}.`} /> : null}
    </>
  );
}

function Notes({ failed, capped }: { failed: string | null; capped: boolean }): ReactNode {
  return (
    <>
      {failed === null ? null : <Note danger text={`Could not read the organization's list. ${failed}`} />}
      {capped ? <Note danger text={`A chat can have up to ${String(CHAT_LABELS_MAX)} labels.`} /> : null}
    </>
  );
}

const submitted = (found: TagSearch): string | null => (found.creatable ? found.typed : found.exact);

function TagMenu({ kind, draft, side, room, width, onPick }: TagMenuProps): ReactNode {
  const palette = useKitPalette();
  const field = TAG_FIELDS[kind];
  const options = useTagOptionsQuery();
  const input = useRef<TextInput>(null);
  const [query, setQuery] = useState('');
  const [lead] = useState(() => (kind === 'label' ? [...draft] : []));
  const [capped, setCapped] = useState(false);
  useFieldFocus(input);
  const sheet = side === 'sheet';
  const touch = useIsTouch();
  const found = tagSearch(query, [...lead, ...(options.data?.[field.list] ?? [])], draft);
  const unread = options.data === undefined;
  const pick = (name: string): void => {
    const full = kind === 'label' && !hasTag(draft, name) && draft.length >= CHAT_LABELS_MAX;
    setCapped(full);
    if (!full) onPick(name);
  };
  const submit = (): void => {
    const name = submitted(found);
    if (name === null) return;
    pick(name);
    setQuery('');
  };
  const frame = sheet ? styles.sheet : { width: Math.min(Math.max(width, MENU_MIN), MENU_MAX), maxHeight: Math.max(room - 2 * DROPDOWN_MENU.padY, 0) };
  return (
    <View style={frame}>
      <TextField ref={input} appearance="filled" name={`chat-${field.noun}-search`} value={query} placeholder="Search or create" autoFocus={!touch && !sheet} onChangeText={setQuery} onSubmit={submit}
        leading={<Icon name="search" size={SEARCH_ICON} color={palette.sub} />} inputProps={SEARCH_PROPS} />
      <DropdownMenuSeparator />
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        <Notes failed={unread && options.isError ? queryError(options.error, 'Metro did not answer.') : null} capped={capped} />
        <Rows kind={kind} draft={draft} found={found} loading={unread && !options.isError} onPick={pick} onSubmit={submit} />
      </ScrollView>
    </View>
  );
}

function Head({ kind, count, lit, pen }: { kind: ChatTagKind; count: number; lit: boolean; pen: boolean }): ReactNode {
  const palette = useKitPalette();
  const color = lit ? palette.link : palette.sub;
  return (
    <>
      <Icon name={TAG_ICONS[kind]} size={ICON_SIZE.sm} color={color} />
      <Text size="2xs" color={lit ? 'link' : 'secondary'} style={styles.caps}>{TAG_FIELDS[kind].label}</Text>
      {count > 0 ? <CountPill count={count} soft /> : null}
      <View style={GROW} />
      <View style={pen ? undefined : styles.hidden}>
        <Icon name="pencil" size={ICON_SIZE.sm} color={color} />
      </View>
    </>
  );
}

function Values({ kind, picked }: { kind: ChatTagKind; picked: readonly string[] }): ReactNode {
  if (picked.length === 0) return <Text size="sm" color="secondary">{TAG_FIELDS[kind].empty}</Text>;
  if (kind !== 'label') return <Text size="sm" numberOfLines={1}>{picked[0]}</Text>;
  return (
    <Row gap={8} wrap align="center">
      {picked.map((label) => <LabelChip key={tagKey(label)} label={label} />)}
    </Row>
  );
}

interface Edit {
  shown: readonly string[];
  error: string | null;
  pick: (name: string, close: () => void) => void;
  closed: () => void;
}

function useTagEdit(chat: Chat, kind: ChatTagKind): Edit {
  const client = useQueryClient();
  const picked = pickedOf(chat.tags, kind);
  const draft = useRef<string[] | null>(null);
  const [held, setHeld] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = (next: string[]): void => {
    if (sameTags(next, picked)) {
      setHeld(null);
      return;
    }
    setError(null);
    setHeld(next);
    changeChatTags(client, chat, tagChange(kind, next))
      .catch((err: unknown) => { setError(queryError(err, `The ${TAG_FIELDS[kind].noun} was not saved.`)); })
      .then(() => { setHeld(draft.current); })
      .catch(logError('chat tags'));
  };
  return {
    shown: held ?? picked,
    error,
    pick: (name, close) => {
      if (kind === 'label') {
        draft.current = toggledTag(held ?? picked, name);
        setHeld(draft.current);
        return;
      }
      save(hasTag(picked, name) ? [] : [name]);
      close();
    },
    closed: () => {
      const next = draft.current;
      draft.current = null;
      if (next !== null) save(next);
    },
  };
}

function TagSection({ chat, kind }: { chat: Chat; kind: ChatTagKind }): ReactNode {
  const field = TAG_FIELDS[kind];
  const touch = useIsTouch();
  const [over, section] = useHover();
  const edit = useTagEdit(chat, kind);
  const [width, setWidth] = useState(0);
  useTagOptionsQuery();
  const menu = (close: () => void, room: number, side: MenuSide): ReactNode => <TagMenu kind={kind} draft={edit.shown} side={side} room={room} width={width} onPick={(name) => { edit.pick(name, close); }} />;
  return (
    <View onPointerEnter={section.onHoverIn} onPointerLeave={section.onHoverOut} onLayout={(event) => { setWidth(event.nativeEvent.layout.width); }}>
      <Column gap={10}>
        <Dropdown label={`Edit ${field.noun}`} align="start" menu={menu} style={styles.head} onClose={edit.closed}>
          {(lit: boolean) => <Head kind={kind} count={kind === 'label' ? edit.shown.length : 0} lit={lit} pen={touch || over || lit} />}
        </Dropdown>
        <Values kind={kind} picked={edit.shown} />
        {edit.error === null ? null : <Text size="xs" color="danger">{edit.error}</Text>}
      </Column>
    </View>
  );
}

export function ChatTagSections({ chat }: { chat: Chat }): ReactNode {
  return TAG_SECTIONS.map((kind) => <TagSection key={kind} chat={chat} kind={kind} />);
}

export function ChatTagsSkeleton(): ReactNode {
  return TAG_SECTIONS.map((kind) => (
    <Column key={kind} gap={10}>
      <View style={styles.head}>
        <Head kind={kind} count={0} lit={false} pen={false} />
      </View>
      <Skeleton>
        <SkeletonText size="sm" width={PENDING[kind]} />
      </Skeleton>
    </Column>
  ));
}
