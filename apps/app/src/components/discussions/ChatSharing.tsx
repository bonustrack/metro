import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { changeChat, type Chat, type ChatAccess, type ChatChange } from '@metro-labs/client/api/chats';
import type { Member } from '@metro-labs/client/api/organization';
import type { OrgRole } from '@metro-labs/client/api/roles';
import { AgentAvatar } from '../AgentAvatar.js';
import { Dropdown, type MenuItem, type MenuSide } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { Modal } from '../Modal.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { ACCESS_ICON } from './ChatMembers.js';
import { ShareGlyph, SharePicker, useShareEdit } from './SharePicker.js';
import { memberLabel } from '../../lib/chat-members.js';
import { putChat, refreshChat } from '../../lib/chat-queries.js';
import { ACCESS_WORDS, guestSeat, memberSeat, orgChange, orgChoiceOf, roleNote, roleSeat, type OrgChoice } from '../../lib/chat-share.js';
import { copyText } from '../../lib/clipboard.js';
import { logError } from '../../lib/log.js';
import { useRolesQuery } from '../../lib/people-queries.js';
import { queryError, useOrganizationQuery } from '../../lib/queries.js';
import { sharedLink } from '../../lib/shared-chat.js';
import { providerWords, useSignInOptions } from '../../lib/sign-in-options.js';

const RULE = 'When someone has two levels, the higher one counts.';
const ORG_WORDS: Record<OrgChoice, string> = { none: 'No access', read: 'Can read', write: 'Can write' };
const ORG_ICON: Record<OrgChoice, IconName> = { none: 'lock', ...ACCESS_ICON };
const ORG_CHOICES: OrgChoice[] = ['write', 'read', 'none'];
const LEVELS: ChatAccess[] = ['write', 'read'];
const ROW_HEIGHT = 44;

interface Saving {
  busy: boolean;
  error: string | null;
  save: (change: ChatChange | string) => void;
}

function useSaving(chat: Chat): Saving {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = (change: ChatChange | string): void => {
    if (typeof change === 'string') {
      setError(change);
      return;
    }
    setBusy(true);
    setError(null);
    changeChat(chat.id, change)
      .then(async (saved) => {
        await putChat(client, saved);
        refreshChat(client, chat.id).catch(logError('chat refresh'));
      })
      .catch((err: unknown) => { setError(queryError(err, 'The sharing was not saved.')); })
      .finally(() => { setBusy(false); });
  };
  return { busy, error, save };
}

function Line({ face, title, note, children }: { face: ReactNode; title: string; note?: string; children?: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={12} minHeight={ROW_HEIGHT}>
      {face}
      <Column weight={1} minWidth={0}>
        <Text size="md" numberOfLines={1}>{title}</Text>
        {note === undefined ? null : <Text size="xs" color="secondary" numberOfLines={1}>{note}</Text>}
      </Column>
      {children}
    </Row>
  );
}

function Level({ label, icon, shown, items, fixed }: { label: string; icon: IconName; shown: string; items: MenuItem[]; fixed: boolean }): ReactNode {
  const palette = useKitPalette();
  const face = (
    <Row align="center" gap={6} padding={{ x: 8, y: 6 }} radius={8}>
      <Icon name={icon} size={ICON_SIZE.sm} color={palette.sub} />
      <Text size="sm" color="secondary">{shown}</Text>
      {fixed ? null : <Icon name="chevronDown" size={ICON_SIZE.sm} color={palette.sub} />}
    </Row>
  );
  return fixed ? face : <Dropdown label={label} items={items} align="end">{face}</Dropdown>;
}

const seatItems = (now: ChatAccess, levels: readonly ChatAccess[], set: (access: ChatAccess | null) => void): MenuItem[] => [
  ...levels.map((access) => ({ label: ACCESS_WORDS[access], icon: ACCESS_ICON[access], selected: access === now, onSelect: () => { set(access); } })),
  { label: 'Remove', icon: 'trash' as const, danger: true, onSelect: () => { set(null); } },
];

function Section({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <Column gap={2}>
      <Text size="xs" color="secondary">{title}</Text>
      {children}
    </Column>
  );
}

interface Listed {
  members: readonly Member[] | undefined;
  roles: readonly OrgRole[];
  self: string | null;
}

function useListed(): Listed {
  const organization = useOrganizationQuery().data;
  const roles = useRolesQuery().data ?? [];
  return { members: organization?.members, roles, self: organization?.self ?? null };
}

const FIELD = { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: ROW_HEIGHT, paddingHorizontal: 12, borderRadius: 4 } as const;

function Invite({ chat }: { chat: Chat }): ReactNode {
  const palette = useKitPalette();
  const edit = useShareEdit(chat);
  const [width, setWidth] = useState(0);
  const menu = (_close: () => void, room: number, side: MenuSide): ReactNode => <SharePicker chat={chat} edit={edit} side={side} room={room} width={width} />;
  return (
    <Column gap={6} onLayout={(event) => { setWidth(event.nativeEvent.layout.width); }}>
      <Dropdown label="Add people" align="start" menu={menu} onClose={edit.closed} style={[FIELD, { backgroundColor: palette.border }]}>
        <Icon name="userAdd" size={ICON_SIZE.md} color={palette.sub} />
        <Text size="md" color="secondary" numberOfLines={1}>{chat.share ? 'Add a member, a role or an email address' : 'Add a member or a role'}</Text>
      </Dropdown>
      {edit.error === null ? null : <Text size="sm" color="danger">{edit.error}</Text>}
    </Column>
  );
}

interface PartProps {
  chat: Chat;
  listed: Listed;
  saving: Saving;
}

function People({ chat, listed, saving }: PartProps): ReactNode {
  const person = (id: string): Member | undefined => listed.members?.find((member) => member.userId === id);
  const name = (id: string): string => `${memberLabel(person(id) ?? { name: null, email: null })}${id === listed.self ? ' (you)' : ''}`;
  const face = (id: string): ReactNode => <AgentAvatar seed={id} src={person(id)?.picture ?? null} size={AVATAR_SIZE.row} />;
  const levelOf = (id: string): ChatAccess => (chat.readers.includes(id) ? 'read' : 'write');
  return (
    <Section title="People with access">
      <Line face={face(chat.createdBy)} title={name(chat.createdBy)}>
        <Level label="Owner" icon="crown" shown="Owner" fixed items={[]} />
      </Line>
      {chat.members.filter((id) => id !== chat.createdBy).map((id) => (
        <Line key={id} face={face(id)} title={name(id)}>
          <Level label={`Access of ${name(id)}`} icon={ACCESS_ICON[levelOf(id)]} shown={ACCESS_WORDS[levelOf(id)]} fixed={saving.busy} items={seatItems(levelOf(id), LEVELS, (access) => { saving.save(memberSeat(chat, id, access)); })} />
        </Line>
      ))}
      {chat.roles.map((seat) => (
        <Line key={seat.id} face={<ShareGlyph name="users" />} title={seat.name} note={roleNote(listed.roles.find((role) => role.id === seat.id))}>
          <Level label={`Access of the role ${seat.name}`} icon={ACCESS_ICON[seat.access]} shown={ACCESS_WORDS[seat.access]} fixed={saving.busy} items={seatItems(seat.access, LEVELS, (access) => { saving.save(roleSeat(chat, seat.id, access)); })} />
        </Line>
      ))}
      {chat.guests.map((guest) => (
        <Line key={guest.id} face={<AgentAvatar seed={guest.id} src={null} size={AVATAR_SIZE.row} />} title={guest.email} note="Guest, outside the organization">
          <Level label={`Access of ${guest.email}`} icon={ACCESS_ICON[guest.access]} shown={ACCESS_WORDS[guest.access]} fixed={saving.busy || !chat.share} items={seatItems(guest.access, LEVELS, (access) => { saving.save(guestSeat(chat, guest.id, access)); })} />
        </Line>
      ))}
    </Section>
  );
}

function General({ chat, saving, organization }: { chat: Chat; saving: Saving; organization: string }): ReactNode {
  const org = orgChoiceOf(chat);
  const orgItems: MenuItem[] = ORG_CHOICES.filter((choice) => choice !== 'read' || chat.roleSharing).map((choice) => ({ label: ORG_WORDS[choice], icon: ORG_ICON[choice], selected: choice === org, onSelect: () => { if (choice !== org) saving.save(orgChange(choice)); } }));
  const linkItems: MenuItem[] = [true, false].map((on) => ({ label: ORG_WORDS[on ? 'read' : 'none'], icon: ORG_ICON[on ? 'read' : 'none'], selected: on === chat.public, onSelect: () => { if (on !== chat.public) saving.save({ public: on }); } }));
  return (
    <Section title="General access">
      <Line face={<ShareGlyph name="officeBuilding" />} title={`Everyone in ${organization}`}>
        <Level label="Access of the organization" icon={ORG_ICON[org]} shown={ORG_WORDS[org]} fixed={saving.busy} items={orgItems} />
      </Line>
      {chat.share || chat.public ? (
        <Line face={<ShareGlyph name="globe" />} title="Anyone with the link" note="Without signing in. Never to write.">
          <Level label="Access of anyone with the link" icon={ORG_ICON[chat.public ? 'read' : 'none']} shown={ORG_WORDS[chat.public ? 'read' : 'none']} fixed={saving.busy || !chat.share} items={linkItems} />
        </Line>
      ) : null}
    </Section>
  );
}

function noteOf(chat: Chat, providers: string): string {
  if (chat.guests.length === 0) return RULE;
  const writes = chat.guests.some((guest) => guest.access === 'write') ? ' A guest who can write talks to the agent like a member with the Everyone role, sends text only and never approves anything.' : '';
  return `${RULE} Metro sends no email: send a guest the link, they sign in with ${providers} using that address.${writes}`;
}

function CopyLink({ id }: { id: string }): ReactNode {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    copyText(sharedLink(id)).then(setCopied).catch(logError('copy link'));
  };
  return <Button color="secondary" label={copied ? 'Link copied' : 'Copy link'} onPress={copy} />;
}

export function ShareModal({ chat, onClose }: { chat: Chat; onClose: () => void }): ReactNode {
  const saving = useSaving(chat);
  const listed = useListed();
  const organization = useOrganizationQuery().data?.name ?? 'the organization';
  const providers = providerWords(useSignInOptions()?.providers ?? []);
  return (
    <Modal title="Share this chat" open onClose={onClose}>
      <Column gap={16}>
        <Invite chat={chat} />
        <People chat={chat} listed={listed} saving={saving} />
        <General chat={chat} saving={saving} organization={organization} />
        <Text size="xs" color="secondary">{noteOf(chat, providers)}</Text>
        {saving.error === null ? null : <Text size="sm" color="danger">{saving.error}</Text>}
        <Row align="center" justify="spaceBetween" gap={12}>
          <CopyLink id={chat.id} />
          <Button color="primary" label="Done" onPress={onClose} />
        </Row>
      </Column>
    </Modal>
  );
}
