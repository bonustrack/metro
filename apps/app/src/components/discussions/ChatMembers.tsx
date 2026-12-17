import { useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { changeChat, personName, type Chat, type ChatPerson } from '@metro-labs/client/api/chats';
import { AgentAvatar } from '../AgentAvatar.js';
import type { MenuSide } from '../Dropdown.js';
import { Icon } from '../Icon.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import type { AgentFace } from './ChatMessages.js';
import { SideSection } from './ChatSideSection.js';
import { EditPen, PickerFrame, PickLoading, PickNote, PickRow, RowText } from './PickerParts.js';
import { memberChoices, memberLabel, sameMembers, toggledMember } from '../../lib/chat-members.js';
import { putChat, refreshChat } from '../../lib/chat-queries.js';
import { logError } from '../../lib/log.js';
import { queryError, useOrganizationQuery } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';

export const MEMBER_ROW = 44;

function Member({ seed, picture, name, owner }: { seed: string; picture: string | null; name: string; owner: boolean }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row align="center" gap={12} height={MEMBER_ROW}>
      <AgentAvatar seed={seed} src={picture} size={AVATAR_SIZE.row} />
      <Text size="sm" numberOfLines={1} style={SHRINK}>{name}</Text>
      {owner ? <Icon name="crown" size={ICON_SIZE.sm} color={palette.sub} /> : null}
    </Row>
  );
}

interface MembersMenuProps {
  owner: string;
  draft: readonly string[];
  side: MenuSide;
  room: number;
  width: number;
  onToggle: (id: string) => void;
}

function MembersMenu({ owner, draft, side, room, width, onToggle }: MembersMenuProps): ReactNode {
  const { data, error } = useOrganizationQuery();
  const [query, setQuery] = useState('');
  const [lead] = useState(() => [...draft]);
  const shown = memberChoices(data?.members ?? [], owner, lead, query);
  const loading = data === undefined && error === null;
  const submit = (): void => {
    const [only, more] = shown;
    if (only === undefined || more !== undefined || query.trim() === '') return;
    onToggle(only.userId);
    setQuery('');
  };
  return (
    <PickerFrame name="chat-members-search" placeholder="Search members" query={query} onQuery={setQuery} onSubmit={submit} side={side} room={room} width={width}>
      {data === undefined && error !== null ? <PickNote danger text={`Could not read the members. ${queryError(error, 'metro.box did not answer.')}`} /> : null}
      {shown.map((member) => (
        <PickRow key={member.userId} label={memberLabel(member)} checked={draft.includes(member.userId)} role="checkbox" onPress={() => { onToggle(member.userId); }}>
          <AgentAvatar seed={member.userId} src={member.picture} size={AVATAR_SIZE.row} />
          <RowText text={memberLabel(member)} />
        </PickRow>
      ))}
      {loading ? <PickLoading /> : null}
      {data !== undefined && shown.length === 0 ? <PickNote text={query.trim() === '' ? 'Nobody else is in this organization yet.' : 'No matching members.'} /> : null}
    </PickerFrame>
  );
}

interface MembersEdit {
  shown: readonly string[];
  error: string | null;
  toggle: (id: string) => void;
  closed: () => void;
}

function useMembersEdit(chat: Chat): MembersEdit {
  const client = useQueryClient();
  const draft = useRef<string[] | null>(null);
  const [held, setHeld] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = (next: string[]): void => {
    if (sameMembers(next, chat.members)) {
      setHeld(null);
      return;
    }
    setError(null);
    changeChat(chat.id, { members: next })
      .then(async (saved) => {
        await putChat(client, saved);
        refreshChat(client, chat.id).catch(logError('chat refresh'));
      })
      .catch((err: unknown) => { setError(queryError(err, 'The members were not saved.')); })
      .then(() => { setHeld(draft.current); })
      .catch(logError('chat members'));
  };
  return {
    shown: held ?? chat.members,
    error,
    toggle: (id) => {
      draft.current = toggledMember(held ?? chat.members, id);
      setHeld(draft.current);
    },
    closed: () => {
      const next = draft.current;
      draft.current = null;
      if (next !== null) save(next);
    },
  };
}

export function ChatMembers({ chat, people, agent }: { chat: Chat; people: ChatPerson[]; agent: AgentFace }): ReactNode {
  const edit = useMembersEdit(chat);
  const organization = useOrganizationQuery().data;
  const [width, setWidth] = useState(0);
  const ids = [chat.createdBy, ...edit.shown.filter((id) => id !== chat.createdBy)];
  const personOf = (id: string): ChatPerson | undefined => people.find((one) => one.id === id) ?? organization?.members.filter((one) => one.userId === id).map((one) => ({ id, name: one.name, email: one.email, picture: one.picture }))[0];
  const menu = (_close: () => void, room: number, side: MenuSide): ReactNode => <MembersMenu owner={chat.createdBy} draft={edit.shown} side={side} room={room} width={width} onToggle={edit.toggle} />;
  const pen = (over: boolean, left: () => void): ReactNode => <EditPen label="Edit members" over={over} menu={menu} onClose={() => { left(); edit.closed(); }} />;
  return (
    <View onLayout={(event) => { setWidth(event.nativeEvent.layout.width); }}>
      <Column gap={10}>
        <SideSection id="members" icon="users" label="Members" count={ids.length + 1} action={chat.manage && chat.shared === 'private' ? pen : undefined}>
          <Column>
            <Member seed={agent.seed} picture={agent.avatar} name={agent.name} owner={false} />
            {ids.map((id) => {
              const person = personOf(id);
              return <Member key={id} seed={id} picture={person?.picture ?? null} name={personName(person)} owner={id === chat.createdBy} />;
            })}
          </Column>
          {chat.shared === 'organization' ? <Text size="sm" color="secondary">Everyone in the organization can open this chat.</Text> : null}
        </SideSection>
        {edit.error === null ? null : <Text size="xs" color="danger">{edit.error}</Text>}
      </Column>
    </View>
  );
}
