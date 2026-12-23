import { useEffect, useRef, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { DropdownMenuItem } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Dropdown } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { accountName, type ModelMenu } from '../../lib/chat-model-menu.js';
import type { ModelFilters } from '../../lib/model-filters.js';
import { useIsTouch } from '../../lib/media.js';
import { nextIndex } from '../../lib/menu-keys.js';
import { GROW, NO_SHRINK, SHRINK, WEB } from '../../lib/style.js';

const styles = StyleSheet.create({
  trigger: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 },
  box: { width: 16, height: 16, marginRight: 2, borderWidth: 1, borderRadius: 4, justifyContent: 'center', alignItems: 'center' },
  clear: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
});

interface Option {
  id: string;
  label: string;
  short?: string;
}

interface FilterProps {
  options: Option[];
  value: string;
  select: (id: string) => void;
}

function useOptionKeys(active: number) {
  const ref = useRef<View>(null);
  const touch = useIsTouch();
  useEffect(() => {
    const list = ref.current;
    if (!WEB || touch || !(list instanceof HTMLElement)) return undefined;
    const items = Array.from(list.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const focus = (index: number): void => { items[index]?.focus(); };
    const frame = requestAnimationFrame(() => { focus(Math.max(active, 0)); });
    const down = (event: KeyboardEvent): void => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !list.contains(target)) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      event.stopPropagation();
      focus(nextIndex(items.indexOf(target), items.length, event.key === 'ArrowDown' ? 1 : -1, false));
    };
    window.addEventListener('keydown', down, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('keydown', down, true); };
  }, [active, touch]);
  return ref;
}

function Options({ options, value, select, room, width }: FilterProps & { room: number; width?: number }): ReactNode {
  const ref = useOptionKeys(options.findIndex((item) => item.id === value));
  const size = { maxHeight: room, width };
  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={size} nestedScrollEnabled>
      <View ref={ref}>
        {options.map(({ id, label }) => <DropdownMenuItem key={id} label={label} selected={value === id} onPress={() => { select(id); }} />)}
      </View>
    </ScrollView>
  );
}

function Filter({ name, options, value, select }: FilterProps & { name: 'Family' | 'Account' }): ReactNode {
  const palette = useKitPalette();
  if (options.length < 2) return null;
  const picked = options.find((item) => item.id === value);
  const items = [{ id: '', label: name === 'Family' ? 'All families' : 'All accounts' }, ...options];
  const width = name === 'Family' ? 170 : 320;
  const label = picked === undefined ? name : `${name}: ${picked.label}`;
  return (
    <Dropdown label={label} style={styles.trigger} shrink={name === 'Account'} align="start"
      menu={(close, room, side) => <Options options={items} value={value} select={(id) => { close(); select(id); }} room={side === 'sheet' ? Math.floor(room * 0.65) : room - 8} width={side === 'sheet' ? undefined : width} />}>
      {(lit) => {
        const color = lit || picked !== undefined ? palette.link : palette.text;
        return (
          <>
            <Text size="sm" color={color} numberOfLines={1} style={SHRINK}>{picked?.short ?? picked?.label ?? name}</Text>
            <View style={NO_SHRINK}><Icon name="chevronDown" color={color} size={ICON_SIZE.sm} /></View>
          </>
        );
      }}
    </Dropdown>
  );
}

interface FiltersProps {
  menu: ModelMenu;
  filters: ModelFilters;
  active: boolean;
  update: (change: Partial<ModelFilters>) => void;
  clear: () => void;
}

export function Filters({ menu, filters, active, update, clear }: FiltersProps): ReactNode {
  const palette = useKitPalette();
  const { family, account, latest } = filters;
  const families = menu.families.map((id) => ({ id, label: id }));
  const accounts = menu.accounts.map((item) => ({ id: item.id, label: accountName(item), short: item.detail ?? item.title }));
  const box = { borderColor: latest ? palette.link : palette.text, backgroundColor: latest ? palette.link : 'transparent' };
  return (
    <Row align="center" gap={10} padding={{ x: PANE_GUTTER }}>
      <Pressable accessibilityRole="switch" accessibilityLabel="Latest only" aria-checked={latest} onPress={() => { update({ latest: !latest }); }} style={[styles.trigger, NO_SHRINK]}>
        <View style={[styles.box, box]}>{latest ? <Icon name="check" color={palette.bg} size={ICON_SIZE.sm} /> : null}</View>
        <Text size="sm" color={latest ? 'link' : 'text'}>Latest only</Text>
      </Pressable>
      <Filter name="Family" options={families} value={family} select={(id) => { update({ family: id }); }} />
      <Filter name="Account" options={accounts} value={account} select={(id) => { update({ account: id }); }} />
      <View style={GROW} />
      {active ? <Pressable accessibilityRole="button" accessibilityLabel="Clear filters" onPress={clear} style={styles.clear}><Text size="sm">Clear</Text></Pressable> : null}
    </Row>
  );
}
