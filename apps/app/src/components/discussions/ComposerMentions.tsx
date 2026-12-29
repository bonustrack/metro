import type { ReactNode, RefObject } from 'react';
import { StyleSheet, View, type TextInput, type ViewStyle } from 'react-native';
import { DropdownMenu, DropdownMenuItem } from '@stage-labs/kit/react-native/menu';
import { AgentAvatar } from '../AgentAvatar.js';
import { AVATAR_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { chatQuery, insertChatLink, linkStarts } from '../../lib/chat-link-text.js';
import type { ChatLinkChoice } from '../../lib/chat-link-choices.js';
import { useIsNarrow } from '../../lib/media.js';
import type { WireText } from '../../lib/use-wire-text.js';
import { activeMention, insertMention, matchPeople, mentionKey, mentionQuery, type MentionChoice } from '../../lib/mention-menu.js';
import type { SkillSource } from '@metro-labs/client/api/chat-skills';
import { KEEP_FOCUS, useSkillMenu, useTyped, type SkillMenu } from './ComposerSkills.js';

const MENU_WIDTH = 260;
const CHATS_WIDTH = 400;

const styles = StyleSheet.create({ menu: { position: 'absolute', left: 0, bottom: '100%', marginBottom: 8, zIndex: 4 }, wide: { right: 0 }, inset: { left: PANE_GUTTER }, insetWide: { right: PANE_GUTTER } });

const MENU_BOX: ViewStyle = { width: MENU_WIDTH };
const CHATS_BOX: ViewStyle = { width: '100%', maxWidth: CHATS_WIDTH };

const NO_CHATS: readonly ChatLinkChoice[] = [];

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

interface ChatMenu extends FieldMenu {
  matches: ChatLinkChoice[];
  active: number;
  pick: (chat: ChatLinkChoice) => void;
}

function useChatMenu(chats: readonly ChatLinkChoice[], field: WireText, input: RefObject<TextInput | null>): ChatMenu {
  const starts = linkStarts(field.wire);
  const hash = { read: (text: string, caret: number) => chatQuery(text, caret, starts), keyOf: mentionKey, insert: insertChatLink };
  const typed = useTyped(field.text, field.setText, input, hash, chats.length > 0);
  const matches = typed.query === null || typed.closed ? [] : matchPeople(chats, typed.query.typed);
  const active = activeMention(matches, typed.key, typed.lit);
  const { pick, onKey } = typed.keys(matches.map((chat) => ({ ...chat, name: chat.link })), active, matches.length > 0, (chat) => chat.id);
  return { matches, active, selection: typed.selection, onSelection: typed.onSelection, onKey, pick: (chat) => { pick({ ...chat, name: chat.link }); } };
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
  chatsOf?: readonly ChatLinkChoice[];
}

export function useComposerMenus(sources: MenuSources, field: WireText, input: RefObject<TextInput | null>): { skills: SkillMenu; mentions: MentionMenu; chats: ChatMenu; field: FieldMenu } {
  const { text, setText } = field;
  const skills = useSkillMenu(sources.skillsOf ?? null, text, setText, input);
  const mentions = useMentionMenu(sources.mentionsOf ?? null, text, setText, input);
  const chats = useChatMenu(sources.chatsOf ?? NO_CHATS, field, input);
  return { skills, mentions, chats, field: joinMenus(chats, joinMenus(mentions, skills)) };
}

export function MentionMenuView({ menu }: { menu: MentionMenu }): ReactNode {
  const narrow = useIsNarrow();
  if (menu.matches.length === 0) return null;
  return (
    <View style={StyleSheet.flatten([styles.menu, narrow ? styles.inset : null])} {...KEEP_FOCUS}>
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

export function ChatMenuView({ menu }: { menu: ChatMenu }): ReactNode {
  const narrow = useIsNarrow();
  if (menu.matches.length === 0) return null;
  return (
    <View style={StyleSheet.flatten([styles.menu, styles.wide, narrow ? styles.inset : null, narrow ? styles.insetWide : null])} {...KEEP_FOCUS}>
      <DropdownMenu style={CHATS_BOX}>
        {menu.matches.map((chat, at) => (
          <DropdownMenuItem key={chat.id} label={`#${chat.name}`} highlighted={at === menu.active} onPress={() => { menu.pick(chat); }} />
        ))}
      </DropdownMenu>
    </View>
  );
}
