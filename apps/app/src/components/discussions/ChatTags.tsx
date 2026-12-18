import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Badge } from '@stage-labs/kit/react-native/badge';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Chat } from '@metro-labs/client/api/chats';
import { CHAT_LABELS_MAX, CHAT_PRIORITIES, hasTag, tagKey, type ChatFieldKind, type ChatTagKind } from '@metro-labs/core/chat-tags';
import { Dropdown, type MenuSide } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { SideSection } from './ChatSideSection.js';
import { EditPen, PickerFrame, PickerList, PickLoading, PickNote, PickRow, RowText } from './PickerParts.js';
import { changeChatTags, useTagOptionsQuery } from '../../lib/chat-queries.js';
import { pickedOf, sameTags, TAG_FIELDS, tagChange, tagEditing, tagNames, tagSearch, toggledTag, type TagSearch } from '../../lib/chat-tags.js';
import { queryError } from '../../lib/queries.js';
import { hoverColor } from '../../lib/theme.js';
import { useHeldDraft } from '../../lib/use-action.js';

export const TAG_ICONS: Record<ChatFieldKind, IconName> = { project: 'folder', status: 'circleDashed', priority: 'flag', label: 'tag' };
const PENDING: Record<ChatFieldKind, number> = { project: 96, status: 64, priority: 64, label: 120 };
const CREATE_ICON = 14;
const VALUE_BLEED_X = 6;
const VALUE_BLEED_Y = 4;

const styles = StyleSheet.create({
  chip: { height: 26, paddingLeft: 9, paddingRight: 9, gap: 4, maxWidth: '100%' },
  value: { marginHorizontal: -VALUE_BLEED_X, marginVertical: -VALUE_BLEED_Y, paddingHorizontal: VALUE_BLEED_X, paddingVertical: VALUE_BLEED_Y, borderRadius: 8 },
});

function LabelChip({ label, background }: { label: string; background?: string }): ReactNode {
  const palette = useKitPalette();
  return <Badge label={label} size="lg" fontWeight="normal" color={palette.text} background={background ?? palette.border} truncate style={styles.chip} />;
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
      {loading ? <PickLoading /> : null}
      {found.creatable ? (
        <PickRow label={`Create ${noun} ${found.typed}`} checked={false} role="button" onPress={onSubmit}>
          <Icon name="plus" size={CREATE_ICON} color={palette.text} />
          <RowText text={`Create "${found.typed}"`} />
        </PickRow>
      ) : null}
      {!loading && found.shown.length === 0 && !found.creatable ? <PickNote text={`Type to create a ${noun}.`} /> : null}
    </>
  );
}

function Notes({ failed, capped }: { failed: string | null; capped: boolean }): ReactNode {
  return (
    <>
      {failed === null ? null : <PickNote danger text={`Could not read the organization's list. ${failed}`} />}
      {capped ? <PickNote danger text={`A chat can have up to ${String(CHAT_LABELS_MAX)} labels.`} /> : null}
    </>
  );
}

const submitted = (found: TagSearch): string | null => (found.creatable ? found.typed : found.exact);

function TagMenu({ kind, draft, side, room, width, onPick }: TagMenuProps): ReactNode {
  const field = TAG_FIELDS[kind];
  const options = useTagOptionsQuery();
  const [query, setQuery] = useState('');
  const [lead] = useState(() => (kind === 'label' ? [...draft] : []));
  const [capped, setCapped] = useState(false);
  const found = tagSearch(query, [...lead, ...(options.data === undefined ? [] : tagNames(options.data, kind))], draft);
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
  return (
    <PickerFrame name={`chat-${field.noun}-search`} placeholder="Search or create" query={query} onQuery={setQuery} onSubmit={submit} side={side} room={room} width={width}>
      <Notes failed={unread && options.isError ? queryError(options.error, 'Metro did not answer.') : null} capped={capped} />
      <Rows kind={kind} draft={draft} found={found} loading={unread && !options.isError} onPick={pick} onSubmit={submit} />
    </PickerFrame>
  );
}

function PriorityMenu({ draft, side, room, width, onPick }: Omit<TagMenuProps, 'kind'>): ReactNode {
  return (
    <PickerList side={side} room={room} width={width}>
      {CHAT_PRIORITIES.map((name) => (
        <PickRow key={name} label={name} checked={hasTag(draft, name)} role="radio" onPress={() => { onPick(name); }}>
          <RowText text={name} />
        </PickRow>
      ))}
    </PickerList>
  );
}

function Values({ kind, picked }: { kind: ChatFieldKind; picked: readonly string[] }): ReactNode {
  if (picked.length === 0) return <Text size="sm" color="secondary">{TAG_FIELDS[kind].empty}</Text>;
  if (kind !== 'label') return <Text size="sm" numberOfLines={1}>{picked[0]}</Text>;
  return (
    <Row gap={8} wrap align="center">
      {picked.map((label) => <LabelChip key={tagKey(label)} label={label} />)}
    </Row>
  );
}

type TagPicker = (close: () => void, room: number, side: MenuSide) => ReactNode;

function ValueButton({ label, menu, onClose, children }: { label: string; menu: TagPicker; onClose: () => void; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const lit = { backgroundColor: hoverColor(palette) };
  return (
    <Dropdown label={label} align="start" menu={menu} style={styles.value} hoverStyle={lit} onClose={onClose}>
      {children}
    </Dropdown>
  );
}

interface Edit {
  shown: readonly string[];
  error: string | null;
  pick: (name: string, close: () => void) => void;
  closed: () => void;
}

function useTagEdit(chat: Chat, kind: ChatFieldKind): Edit {
  const client = useQueryClient();
  const picked = pickedOf(chat.tags, kind);
  const draft = useHeldDraft<string[]>((next) => (sameTags(next, picked) ? null : changeChatTags(client, chat, tagChange(kind, next))), `The ${TAG_FIELDS[kind].noun} was not saved.`, 'chat tags');
  return {
    shown: draft.held ?? picked,
    error: draft.error,
    pick: (name, close) => {
      if (kind === 'label') {
        draft.hold(toggledTag(draft.held ?? picked, name));
        return;
      }
      draft.save(hasTag(picked, name) ? [] : [name]);
      close();
    },
    closed: draft.closed,
  };
}

function TagSection({ chat, kind, corner }: { chat: Chat; kind: ChatFieldKind; corner: boolean }): ReactNode {
  const field = TAG_FIELDS[kind];
  const edit = useTagEdit(chat, kind);
  const editing = tagEditing(chat.access, kind, edit.shown);
  const [width, setWidth] = useState(0);
  useTagOptionsQuery();
  const menu: TagPicker = (close, room, side) => {
    const pick = (name: string): void => { edit.pick(name, close); };
    return kind === 'priority' ? <PriorityMenu draft={edit.shown} side={side} room={room} width={width} onPick={pick} /> : <TagMenu kind={kind} draft={edit.shown} side={side} room={room} width={width} onPick={pick} />;
  };
  const closed = (left: () => void) => (): void => { left(); edit.closed(); };
  const values = <Values kind={kind} picked={edit.shown} />;
  const pen = editing === null ? undefined : (over: boolean, left: () => void): ReactNode => <EditPen label={editing.pen} over={over} menu={menu} onClose={closed(left)} />;
  return (
    <View onLayout={(event) => { setWidth(event.nativeEvent.layout.width); }}>
      <Column gap={10}>
        <SideSection id={field.list} icon={TAG_ICONS[kind]} label={field.label} count={kind === 'label' && edit.shown.length > 0 ? edit.shown.length : undefined} action={pen} corner={corner}>
          {(left) => (editing === null ? values : <ValueButton label={editing.value} menu={menu} onClose={closed(left)}>{values}</ValueButton>)}
        </SideSection>
        {edit.error === null ? null : <Text size="xs" color="danger">{edit.error}</Text>}
      </Column>
    </View>
  );
}

export function ChatTagSections({ chat, kinds, corner }: { chat: Chat; kinds: readonly ChatFieldKind[]; corner: boolean }): ReactNode {
  return kinds.map((kind, at) => <TagSection key={kind} chat={chat} kind={kind} corner={corner && at === 0} />);
}

export function ChatTagsSkeleton({ kinds }: { kinds: readonly ChatFieldKind[] }): ReactNode {
  return kinds.map((kind) => (
    <SideSection key={kind} id={TAG_FIELDS[kind].list} icon={TAG_ICONS[kind]} label={TAG_FIELDS[kind].label}>
      <Skeleton>
        <SkeletonText size="sm" width={PENDING[kind]} />
      </Skeleton>
    </SideSection>
  ));
}
