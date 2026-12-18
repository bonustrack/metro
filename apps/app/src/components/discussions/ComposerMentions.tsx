import type { ReactNode, RefObject } from 'react';
import { StyleSheet, View, type TextInput, type ViewStyle } from 'react-native';
import { DropdownMenu, DropdownMenuItem } from '@stage-labs/kit/react-native/menu';
import { AgentAvatar } from '../AgentAvatar.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { activeMention, insertMention, matchPeople, mentionKey, mentionQuery, type MentionChoice } from '../../lib/mention-menu.js';
import type { SkillSource } from '@metro-labs/client/api/chat-skills';
import { KEEP_FOCUS, useSkillMenu, useTyped, type SkillMenu } from './ComposerSkills.js';

const MENU_WIDTH = 260;

const styles = StyleSheet.create({ menu: { position: 'absolute', left: 0, bottom: '100%', marginBottom: 8, zIndex: 4 } });

const MENU_BOX: ViewStyle = { width: MENU_WIDTH };

export type FieldMenu = Pick<SkillMenu, 'selection' | 'onSelection' | 'onKey'>;

export interface MentionMenu extends FieldMenu {
  matches: MentionChoice[];
  active: number;
  pick: (person: MentionChoice) => void;
}

const AT = { read: mentionQuery, keyOf: mentionKey, insert: insertMention };

function useMentionMenu(people: readonly MentionChoice[] | null, text: string, setText: (text: string) => void, input: RefObject<TextInput | null>): MentionMenu {
  const typed = useTyped(text, setText, input, AT, people !== null);
  const matches = typed.query === null || people === null || typed.closed ? [] : matchPeople(people, typed.query.typed);
  const active = activeMention(matches, typed.key, typed.lit);
  return { matches, active, selection: typed.selection, onSelection: typed.onSelection, ...typed.keys(matches, active, matches.length > 0, (person) => person.id) };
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
