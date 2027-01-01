import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { personName, type Chat, type ChatAccess, type ChatPerson } from '@metro-labs/client/api/chats';
import { AgentAvatar } from '../AgentAvatar.js';
import { AgentBox } from './AgentBox.js';
import { AgentMark } from './AgentClosed.js';
import type { MenuSide } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { hideRailTip, topTip } from '../shell/RailTip.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import type { AgentFace } from './ChatMessages.js';
import { SideSection } from './ChatSideSection.js';
import { EditPen } from './PickerParts.js';
import { MembersPicker, ShareGlyph, useShareEdit } from './SharePicker.js';
import { orgChoiceOf } from '../../lib/chat-share.js';
import { useOrganizationQuery, useServersQuery } from '../../lib/queries.js';
import { faceOf } from '../../lib/chat-room.js';
import { SHRINK } from '../../lib/style.js';

export const MEMBER_ROW = 36;

export const ACCESS_ICON: Record<ChatAccess, IconName> = { write: 'pencil', read: 'eye' };

interface MemberMark {
  icon: IconName;
  label: string;
}

const OWNER: MemberMark = { icon: 'crown', label: 'Owner' };
const READS: MemberMark = { icon: ACCESS_ICON.read, label: 'Can read' };
const GUEST: Record<ChatAccess, MemberMark> = { read: { icon: 'at', label: 'Guest, can read' }, write: { icon: 'at', label: 'Guest, can write' } };

function Mark({ mark }: { mark: MemberMark }): ReactNode {
  const palette = useKitPalette();
  useEffect(() => hideRailTip, []);
  return (
    <Pressable accessible accessibilityRole="image" accessibilityLabel={mark.label} {...topTip(mark.label)}>
      <Icon name={mark.icon} size={ICON_SIZE.sm} color={palette.sub} />
    </Pressable>
  );
}

function Member({ face, name, marks = [] }: { face: ReactNode; name: string; marks?: (MemberMark | null)[] }): ReactNode {
  return (
    <Row align="center" gap={12} height={MEMBER_ROW}>
      {face}
      <Text size="sm" numberOfLines={1} style={SHRINK}>{name}</Text>
      {marks.map((mark) => (mark === null ? null : <Mark key={mark.label} mark={mark} />))}
    </Row>
  );
}

const face = (id: string, picture: string | null | undefined): ReactNode => <AgentAvatar seed={id} src={picture ?? null} size={AVATAR_SIZE.row} />;

export interface AgentMember {
  id: string;
  face: AgentFace;
}

const agentRow = ({ id, face: agent }: AgentMember): ReactNode => <AgentBox key={id} agent={id}><Member face={<AgentMark>{face(agent.seed, agent.avatar)}</AgentMark>} name={agent.name} /></AgentBox>;

const ownerRow = (id: string, person: ChatPerson | undefined): ReactNode => <Member key={id} face={face(id, person?.picture)} name={personName(person)} marks={[OWNER]} />;

export function PrivateMembers({ people, agents, corner }: { people: ChatPerson[]; agents: readonly AgentMember[]; corner: boolean }): ReactNode {
  return (
    <SideSection id="members" icon="users" label="Members" count={people.length + agents.length} corner={corner}>
      <Column>
        {agents.map(agentRow)}
        {people.map((person) => ownerRow(person.id, person))}
      </Column>
    </SideSection>
  );
}

export function ChatMembers({ chat, people, agents, corner }: { chat: Chat; people: ChatPerson[]; agents: readonly AgentMember[]; corner: boolean }): ReactNode {
  const edit = useShareEdit(chat);
  const organization = useOrganizationQuery().data;
  const [width, setWidth] = useState(0);
  const servers = useServersQuery().data;
  const { members, roles, guests } = edit.draft;
  const inChat = edit.draft.agents.map((id) => agents.find((one) => one.id === id) ?? { id, face: faceOf(servers?.find((one) => one.id === id), id) });
  const personOf = (id: string): ChatPerson | undefined => people.find((one) => one.id === id) ?? organization?.members.filter((one) => one.userId === id).map((one) => ({ id, name: one.name, email: one.email, picture: one.picture }))[0];
  const menu = (_close: () => void, room: number, side: MenuSide): ReactNode => <MembersPicker chat={chat} edit={edit} side={side} room={room} width={width} />;
  const pen = (over: boolean, left: () => void): ReactNode => <EditPen label="Edit members" over={over} menu={menu} onClose={() => { left(); edit.closed(); }} />;
  const org = orgChoiceOf(chat);
  const reads = (access: ChatAccess | undefined): MemberMark | null => (access === 'read' && org !== 'write' ? READS : null);
  return (
    <View onLayout={(event) => { setWidth(event.nativeEvent.layout.width); }}>
      <Column gap={10}>
        <SideSection id="members" icon="users" label="Members" count={members.length + 1 + inChat.length + guests.length} action={chat.manage ? pen : undefined} corner={corner}>
          <Column>
            {inChat.map(agentRow)}
            {ownerRow(chat.createdBy, personOf(chat.createdBy))}
            {members.map((id) => <Member key={id} face={face(id, personOf(id)?.picture)} name={personName(personOf(id))} marks={[reads(chat.readers.includes(id) ? 'read' : 'write')]} />)}
            {guests.map((email) => {
              const guest = chat.guests.find((one) => one.email === email);
              const person = people.find((one) => one.id === guest?.id);
              return <Member key={email} face={face(guest?.id ?? email, person?.picture)} name={person?.name ?? email} marks={[GUEST[guest?.access ?? 'read']]} />;
            })}
            {roles.map((id) => {
              const role = chat.roles.find((one) => one.id === id);
              return <Member key={id} face={<ShareGlyph name="users" />} name={role?.name ?? edit.label(id) ?? 'Role'} marks={[reads(role?.access)]} />;
            })}
            {org === 'none' ? null : <Member face={<ShareGlyph name="officeBuilding" />} name={`Everyone in ${organization?.name ?? 'the organization'}`} marks={[reads(org)]} />}
          </Column>
        </SideSection>
        {edit.error === null ? null : <Text size="xs" color="danger">{edit.error}</Text>}
      </Column>
    </View>
  );
}
