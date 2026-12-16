import { type ReactNode, type RefObject, useState } from 'react';
import { StyleSheet, View, type NativeSyntheticEvent, type TextInput, type TextInputKeyPressEventData, type ViewStyle } from 'react-native';
import { DropdownMenu, DropdownMenuItem } from '@stage-labs/kit/react-native/menu';
import { AgentAvatar } from '../AgentAvatar.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { activeMention, insertMention, matchPeople, mentionKey, mentionQuery, type MentionChoice } from '../../lib/mention-menu.js';
import { caretIn, menuAction, type Caret, type MenuAction, type Span } from '../../lib/skill-menu.js';
import { WEB } from '../../lib/style.js';
import type { SkillSource } from '@metro-labs/client/api/chat-skills';
import { useSkillMenu, type SkillMenu } from './ComposerSkills.js';

const MENU_WIDTH = 260;

const styles = StyleSheet.create({ menu: { position: 'absolute', left: 0, bottom: '100%', marginBottom: 8, zIndex: 4 } });

const MENU_BOX: ViewStyle = { width: MENU_WIDTH };

interface MouseDown {
  onMouseDown?: (event: { preventDefault: () => void }) => void;
}

const KEEP_FOCUS: MouseDown = WEB ? { onMouseDown: (event) => { event.preventDefault(); } } : {};

interface KeyEvent {
  key?: string;
  shiftKey?: boolean;
  isComposing?: boolean;
}

export type FieldMenu = Pick<SkillMenu, 'selection' | 'onSelection' | 'onKey'>;

export interface MentionMenu extends FieldMenu {
  matches: MentionChoice[];
  active: number;
  pick: (person: MentionChoice) => void;
}

function useMentionMenu(people: readonly MentionChoice[] | null, text: string, setText: (text: string) => void, input: RefObject<TextInput | null>): MentionMenu {
  const [caret, setCaret] = useState<Caret | null>(null);
  const [placed, setPlaced] = useState<Span | undefined>(undefined);
  const [lit, setLit] = useState({ key: '', id: '' });
  const [dismissed, setDismissed] = useState<{ key: string; text: string } | null>(null);
  const query = people === null ? null : mentionQuery(text, caretIn(text, caret));
  const key = mentionKey(query);
  const closed = dismissed?.key === key && dismissed.text === text;
  const matches = query === null || people === null || closed ? [] : matchPeople(people, query.typed);
  const active = activeMention(matches, key, lit);
  const pick = (person: MentionChoice): void => {
    if (query === null) return;
    const next = insertMention(text, query.range, person.name);
    setText(next.text);
    setCaret({ at: next.caret, text: next.text });
    setPlaced({ start: next.caret, end: next.caret });
    input.current?.focus();
  };
  const act = (action: MenuAction): void => {
    const chosen = matches[action.kind === 'move' ? action.index : active];
    if (action.kind === 'close') setDismissed({ key, text });
    else if (action.kind === 'move') setLit({ key, id: chosen?.id ?? '' });
    else if (action.kind === 'pick' && chosen !== undefined) pick(chosen);
  };
  const onKey = (event: NativeSyntheticEvent<TextInputKeyPressEventData>): boolean => {
    const native: KeyEvent = event.nativeEvent;
    const action = WEB && matches.length > 0 && native.isComposing !== true ? menuAction(native.key ?? '', native.shiftKey === true, matches.length, active) : null;
    if (action === null) return false;
    event.preventDefault();
    act(action);
    return true;
  };
  const onSelection = (range: Span): void => {
    setCaret({ at: range.end, text });
    setPlaced(undefined);
  };
  return { matches, active, selection: placed, onSelection, onKey, pick };
}

const joinMenus = (first: FieldMenu, second: FieldMenu): FieldMenu => ({
  selection: first.selection ?? second.selection,
  onSelection: (range) => {
    first.onSelection(range);
    second.onSelection(range);
  },
  onKey: (event) => first.onKey(event) || second.onKey(event),
});

interface MenuSources {
  skillsOf?: SkillSource | null;
  mentionsOf?: readonly MentionChoice[] | null;
}

export function useComposerMenus(sources: MenuSources, text: string, setText: (text: string) => void, input: RefObject<TextInput | null>): { skills: SkillMenu; mentions: MentionMenu; field: FieldMenu } {
  const skills = useSkillMenu(sources.skillsOf ?? null, text, setText, input);
  const mentions = useMentionMenu(sources.mentionsOf ?? null, text, setText, input);
  return { skills, mentions, field: joinMenus(mentions, skills) };
}

export function MentionMenuView({ menu }: { menu: MentionMenu }): ReactNode {
  if (menu.matches.length === 0) return null;
  return (
    <View style={styles.menu} {...KEEP_FOCUS}>
      <DropdownMenu style={MENU_BOX}>
        {menu.matches.map((person, at) => (
          <DropdownMenuItem
            key={person.id}
            label={person.name}
            highlighted={at === menu.active}
            icon={<AgentAvatar seed={person.seed} src={person.picture} size={AVATAR_SIZE.row} />}
            onPress={() => { menu.pick(person); }}
          />
        ))}
      </DropdownMenu>
    </View>
  );
}
