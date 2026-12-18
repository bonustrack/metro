import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent, type TextInput, type TextInputKeyPressEventData, type ViewStyle } from 'react-native';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { DROPDOWN_MENU, DropdownMenu, DropdownMenuItem } from '@stage-labs/kit/react-native/menu';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { fetchChatSkills, type SkillChoice, type SkillSource } from '@metro-labs/client/api/chat-skills';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { caretIn, insertSkill, menuAction, menuView, MENU_ROWS, queryKey, scrollFor, skillQuery, type Caret, type MenuAction, type MenuView, type SkillQuery, type Span } from '../../lib/skill-menu.js';
import { orgKey } from '../../lib/queries.js';
import { NO_SHRINK, WEB } from '../../lib/style.js';

const ROW = DROPDOWN_MENU.lineHeight + 2 * DROPDOWN_MENU.itemPadY;
const MENU_WIDTH = 480;
const SKILLS_STALE_MS = 60_000;
const FAILED = 'The skills of this agent could not be loaded.';
const PENDING_NAMES = [60, 44] as const;

const styles = StyleSheet.create({
  menu: { position: 'absolute', left: 0, right: 0, bottom: '100%', marginBottom: 8, zIndex: 4 },
  list: { maxHeight: ROW * MENU_ROWS },
  name: { lineHeight: DROPDOWN_MENU.lineHeight, flexShrink: 0 },
  about: { lineHeight: DROPDOWN_MENU.lineHeight, flexShrink: 1, minWidth: 0 },
  item: { paddingHorizontal: DROPDOWN_MENU.itemPadX, paddingVertical: DROPDOWN_MENU.itemPadY },
});

const MENU_BOX: ViewStyle = { width: '100%', maxWidth: MENU_WIDTH };

interface MouseDown {
  onMouseDown?: (event: { preventDefault: () => void }) => void;
}

export const KEEP_FOCUS: MouseDown = WEB ? { onMouseDown: (event) => { event.preventDefault(); } } : {};

interface KeyEvent {
  key?: string;
  shiftKey?: boolean;
  isComposing?: boolean;
}

export interface SkillMenu {
  view: MenuView | null;
  selection: Span | undefined;
  onSelection: (range: Span) => void;
  onKey: (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => boolean;
  pick: (skill: SkillChoice) => void;
}

const SLASH = { read: skillQuery, keyOf: queryKey, insert: insertSkill };

interface Typed extends Pick<SkillMenu, 'selection' | 'onSelection'> {
  query: SkillQuery | null;
  key: string;
  closed: boolean;
  lit: { key: string; id: string };
  keys: <T extends { name: string }>(matches: T[], active: number, open: boolean, idOf: (choice: T) => string) => { pick: (choice: T) => void; onKey: SkillMenu['onKey'] };
}

export function useTyped(text: string, setText: (text: string) => void, input: RefObject<TextInput | null>, trigger: typeof SLASH, on: boolean): Typed {
  const [caret, setCaret] = useState<Caret | null>(null);
  const [placed, setPlaced] = useState<Span | undefined>(undefined);
  const [lit, setLit] = useState({ key: '', id: '' });
  const [dismissed, setDismissed] = useState<{ key: string; text: string } | null>(null);
  const query = on ? trigger.read(text, caretIn(text, caret)) : null;
  const key = trigger.keyOf(query);
  const onSelection = (range: Span): void => {
    setCaret({ at: range.end, text });
    setPlaced(undefined);
  };
  const keys: Typed['keys'] = (matches, active, open, idOf) => {
    const pick = (choice: { name: string }): void => {
      if (query === null) return;
      const next = trigger.insert(text, query.range, choice.name);
      setText(next.text);
      setCaret({ at: next.caret, text: next.text });
      setPlaced({ start: next.caret, end: next.caret });
      input.current?.focus();
    };
    const act = (action: MenuAction): void => {
      const chosen = matches[action.kind === 'move' ? action.index : active];
      if (action.kind === 'close') setDismissed({ key, text });
      else if (action.kind === 'move') setLit({ key, id: chosen === undefined ? '' : idOf(chosen) });
      else if (action.kind === 'pick' && chosen !== undefined) pick(chosen);
    };
    const onKey = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): boolean => {
      const native: KeyEvent = event.nativeEvent;
      const action = WEB && open && native.isComposing !== true ? menuAction(native.key ?? '', native.shiftKey === true, matches.length, active) : null;
      if (action === null) return false;
      event.preventDefault();
      act(action);
      return true;
    };
    return { pick, onKey };
  };
  return { query, key, closed: dismissed?.key === key && dismissed.text === text, lit, selection: placed, onSelection, keys };
}

const useChatSkills = (source: SkillSource | null, wanted: boolean): UseQueryResult<SkillChoice[]> =>
  useQuery({
    queryKey: orgKey('chat-skills', source?.agent ?? ''),
    queryFn: () => (source === null ? Promise.resolve([]) : fetchChatSkills(source)),
    enabled: source !== null && wanted,
    staleTime: SKILLS_STALE_MS,
    retry: false,
  });

export function useSkillMenu(source: SkillSource | null, text: string, setText: (text: string) => void, input: RefObject<TextInput | null>): SkillMenu {
  const typed = useTyped(text, setText, input, SLASH, source !== null);
  const list = useChatSkills(source, typed.query !== null);
  const view = typed.query === null || typed.closed ? null : menuView(list, typed.query, { key: typed.lit.key, name: typed.lit.id });
  const matches = view?.kind === 'list' ? view.matches : [];
  const active = view?.kind === 'list' ? view.active : 0;
  return { view, selection: typed.selection, onSelection: typed.onSelection, ...typed.keys(matches, active, view !== null, (skill) => skill.name) };
}

function SkillLine({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={10} height={DROPDOWN_MENU.lineHeight}>
      {children}
    </Row>
  );
}

function Placeholder(): ReactNode {
  return (
    <Skeleton>
      {PENDING_NAMES.map((name) => (
        <View key={name} style={styles.item}>
          <SkillLine>
            <View style={NO_SHRINK}>
              <SkeletonText size="sm" width={name} />
            </View>
            <SkeletonText size="sm" width="100%" />
          </SkillLine>
        </View>
      ))}
    </Skeleton>
  );
}

function Failed(): ReactNode {
  return (
    <Row align="center" height={ROW} padding={{ x: DROPDOWN_MENU.itemPadX }}>
      <Text size="sm" color="secondary" numberOfLines={1} style={styles.about}>{FAILED}</Text>
    </Row>
  );
}

function SkillRow({ skill, active, onPick }: { skill: SkillChoice; active: boolean; onPick: SkillMenu['pick'] }): ReactNode {
  const palette = useKitPalette();
  return (
    <DropdownMenuItem label={`/${skill.name}`} highlighted={active} onPress={() => { onPick(skill); }}>
      <SkillLine>
        <Text size="sm" color={palette.link} numberOfLines={1} style={styles.name}>{`/${skill.name}`}</Text>
        {skill.description === '' ? null : <Text size="sm" color="secondary" numberOfLines={1} style={styles.about}>{skill.description}</Text>}
      </SkillLine>
    </DropdownMenuItem>
  );
}

function SkillRows({ matches, active, onPick }: { matches: SkillChoice[]; active: number; onPick: SkillMenu['pick'] }): ReactNode {
  const scroller = useRef<ScrollView>(null);
  const offset = useRef(0);
  useEffect(() => {
    const y = scrollFor(active, offset.current, ROW);
    if (y === null) return;
    offset.current = y;
    scroller.current?.scrollTo({ y, animated: false });
  }, [active]);
  const scrolled = (event: NativeSyntheticEvent<NativeScrollEvent>): void => {
    offset.current = event.nativeEvent.contentOffset.y;
  };
  return (
    <ScrollView ref={scroller} style={styles.list} keyboardShouldPersistTaps="handled" onScroll={scrolled} scrollEventThrottle={16} showsVerticalScrollIndicator={matches.length > MENU_ROWS}>
      {matches.map((skill, at) => (
        <SkillRow key={skill.name} skill={skill} active={at === active} onPick={onPick} />
      ))}
    </ScrollView>
  );
}

function MenuBody({ view, onPick }: { view: MenuView; onPick: SkillMenu['pick'] }): ReactNode {
  if (view.kind === 'loading') return <Placeholder />;
  if (view.kind === 'failed') return <Failed />;
  return <SkillRows matches={view.matches} active={view.active} onPick={onPick} />;
}

export function SkillMenuAnchor({ menu, children }: { menu: SkillMenu; children: ReactNode }): ReactNode {
  return (
    <View>
      {children}
      {menu.view === null ? null : (
        <View style={styles.menu} {...KEEP_FOCUS}>
          <DropdownMenu style={MENU_BOX}>
            <MenuBody view={menu.view} onPick={menu.pick} />
          </DropdownMenu>
        </View>
      )}
    </View>
  );
}
