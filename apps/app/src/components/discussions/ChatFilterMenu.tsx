import { useState, type ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { DROPDOWN_MENU, DropdownMenuItem, DropdownMenuSeparator } from '@stage-labs/kit/react-native/menu';
import { activeAccount } from '@metro-labs/client/auth/account';
import { CHAT_ACTIVITY_WINDOWS, CHAT_FILTER_FIELDS, CHAT_FILTER_MAX, filterKey, NO_TAG_OPTIONS, tagKey, type ChatFilter, type ChatFilterField } from '@metro-labs/core/chat-tags';
import { AgentAvatar } from '../AgentAvatar.js';
import type { MenuSide } from '../Dropdown.js';
import type { IconName } from '../Icon.js';
import { CountPill } from '../ui/CountPill.js';
import { TAG_ICONS } from './ChatTags.js';
import { PickerFrame, PickNote, PickRow, RowText } from './PickerParts.js';
import { Back, MenuHeading, MenuIcon, ValueRow } from './ViewMenuParts.js';
import { filterOptions, toggleFilter } from '../../lib/chat-filters.js';
import { GROUP_BY_LABELS } from '../../lib/chat-groups.js';
import { useChatsQuery, useTagOptionsQuery } from '../../lib/chat-queries.js';
import { useOrganizationQuery, useServersQuery } from '../../lib/queries.js';

type Field = (typeof CHAT_FILTER_FIELDS)[number];
const NAMES: Record<Field, string> = { member: 'Member', ...GROUP_BY_LABELS, has: 'Has' };
const ICONS: Record<Field, IconName> = { member: 'user', ...TAG_ICONS, has: 'funnel' };
const WIDTH = 252;

interface PageProps {
  filters: ChatFilter[];
  onChange: (filters: ChatFilter[]) => void;
  onBack: () => void;
  room: number;
  side: MenuSide;
}

function Clear({ label, onPress }: { label: string; onPress: () => void }): ReactNode {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem label={label} icon={<MenuIcon name="close" />} onPress={onPress} />
    </>
  );
}

function FilterValues({ field, filters, onChange, onBack, room, side }: PageProps & { field: Field }): ReactNode {
  const [query, setQuery] = useState('');
  const [exclude, setExclude] = useState(false);
  const chats = useChatsQuery().data ?? [];
  const tags = useTagOptionsQuery().data ?? NO_TAG_OPTIONS;
  const org = useOrganizationQuery().data;
  const servers = useServersQuery().data;
  const picked = filters.filter((one) => one.field === field);
  const excluded = picked.filter((one) => one.exclude === true).length;
  const checked = new Set(picked.filter((one) => (one.exclude === true) === exclude).map((one) => filterKey(field, one.value)));
  const options = filterOptions(field, chats, tags, picked.map((one) => one.value), activeAccount()?.user.id ?? null, org, servers);
  const needle = tagKey(query.trim());
  const shown = options.filter((one) => [one.label, one.value, one.email ?? ''].some((word) => tagKey(word).includes(needle)));
  const pick = (value: string): void => { onChange(toggleFilter(filters, field, value, exclude)); };
  const submit = (): void => { if (shown.length === 1 && shown[0] !== undefined) pick(shown[0].value); };
  const noun = NAMES[field].toLowerCase();
  const header = <><Back label="Filter" onPress={onBack} /><MenuHeading text={NAMES[field]} /></>;
  const footer = picked.length === 0 ? null : <Clear label={`Clear ${noun}`} onPress={() => { onChange(filters.filter((one) => one.field !== field)); }} />;
  return (
    <PickerFrame name={`filter-${field}`} placeholder={`Search ${noun}`} query={query} onQuery={setQuery} onSubmit={submit} side={side} room={room} width={WIDTH} header={header} footer={footer}>
      {field === 'has' ? null : (
        <PickRow role="checkbox" tabIndex={0} label={`Exclude ${noun}`} checked={exclude} onPress={() => { setExclude(!exclude); }}>
          <MenuIcon name="exclude" />
          <RowText text={`Exclude ${noun}`} />
          {excluded === 0 ? null : <CountPill count={excluded} soft />}
        </PickRow>
      )}
      {filters.length >= CHAT_FILTER_MAX ? <PickNote text="Remove a filter to add another." /> : null}
      {shown.map(({ value, label, picture }) => (
        <PickRow key={value} role="checkbox" tabIndex={0} label={label} checked={checked.has(filterKey(field, value))} onPress={() => { pick(value); }}>
          {field === 'member' ? <AgentAvatar seed={value} src={picture} size={DROPDOWN_MENU.icon} /> : <MenuIcon name={field === 'has' && value === 'draft' ? 'pencil' : ICONS[field]} />}
          <RowText text={label} />
        </PickRow>
      ))}
      {shown.length === 0 ? <PickNote text="No options" /> : null}
    </PickerFrame>
  );
}

export function ChatFilterMenu(props: PageProps): ReactNode {
  const [field, setField] = useState<ChatFilterField | null>(null);
  const { filters, onChange, onBack, side, room } = props;
  const activity = filters.find((one) => one.field === 'activity')?.value ?? 'all';
  const back = (): void => { setField(null); };
  const change = (next: ChatFilter[]): void => { if (next.length <= CHAT_FILTER_MAX) onChange(next); };
  if (field !== null && field !== 'activity') return <FilterValues {...props} field={field} onChange={change} onBack={back} />;
  const frame = side === 'sheet' ? undefined : { maxHeight: room - 2 * DROPDOWN_MENU.padY };
  return (
    <ScrollView style={frame} key={field ?? 'filter'}>
      {field === 'activity' ? (
        <>
          <Back label="Filter" onPress={back} />
          <MenuHeading text="Last activity" />
          {[...CHAT_ACTIVITY_WINDOWS, 'all'].map((value) => (
            <DropdownMenuItem key={value} label={value === 'all' ? 'All' : value} selected={activity === value} onPress={() => { change(toggleFilter(filters, 'activity', value)); back(); }} />
          ))}
        </>
      ) : (
        <>
          <Back onPress={onBack} />
          <MenuHeading text="Filter" />
          <ValueRow icon="clock" label="Last activity" value={activity === 'all' ? 'All' : activity} onPress={() => { setField('activity'); }} />
          {CHAT_FILTER_FIELDS.map((key) => (
            <ValueRow key={key} icon={ICONS[key]} label={NAMES[key]} count={filters.filter((one) => one.field === key).length} onPress={() => { setField(key); }} />
          ))}
          {filters.length === 0 ? null : <Clear label="Clear filters" onPress={() => { change([]); }} />}
        </>
      )}
    </ScrollView>
  );
}
