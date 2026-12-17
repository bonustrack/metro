import { useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { changeChat, type Chat } from '@metro-labs/client/api/chats';
import { AgentAvatar } from '../AgentAvatar.js';
import type { MenuSide } from '../Dropdown.js';
import { Icon, type IconName } from '../Icon.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { PickerFrame, PickLoading, PickNote, PickRow, RowText } from './PickerParts.js';
import { putChat, refreshChat } from '../../lib/chat-queries.js';
import { draftChange, draftOf, shareMatches, toggledShare, type ShareDraft, type ShareMatch } from '../../lib/chat-share.js';
import { logError } from '../../lib/log.js';
import { useRolesQuery } from '../../lib/people-queries.js';
import { queryError, useOrganizationQuery } from '../../lib/queries.js';
import { NO_SHRINK } from '../../lib/style.js';

export interface ShareEdit {
  draft: ShareDraft;
  label: (id: string) => string | undefined;
  error: string | null;
  toggle: (match: ShareMatch) => void;
  closed: () => void;
}

export function useShareEdit(chat: Chat): ShareEdit {
  const client = useQueryClient();
  const draft = useRef<ShareDraft | null>(null);
  const labels = useRef(new Map<string, string>());
  const [held, setHeld] = useState<ShareDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = (next: ShareDraft): void => {
    const change = draftChange(chat, next);
    if (change === null) {
      setHeld(null);
      return;
    }
    setError(null);
    changeChat(chat.id, change)
      .then(async (saved) => {
        await putChat(client, saved);
        refreshChat(client, chat.id).catch(logError('chat refresh'));
      })
      .catch((err: unknown) => { setError(queryError(err, 'The sharing was not saved.')); })
      .then(() => { setHeld(draft.current); })
      .catch(logError('chat sharing'));
  };
  return {
    draft: held ?? draftOf(chat),
    label: (id) => labels.current.get(id),
    error,
    toggle: (match) => {
      labels.current.set(match.id, match.label);
      draft.current = toggledShare(held ?? draftOf(chat), match);
      setHeld(draft.current);
    },
    closed: () => {
      const next = draft.current;
      draft.current = null;
      if (next !== null) save(next);
    },
  };
}

const KIND_ICON: Record<'role' | 'guest', IconName> = { role: 'users', guest: 'at' };

export function ShareGlyph({ name }: { name: IconName }): ReactNode {
  const palette = useKitPalette();
  return (
    <Row width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} align="center" justify="center" style={NO_SHRINK}>
      <Icon name={name} size={ICON_SIZE.md} color={palette.sub} />
    </Row>
  );
}

function Match({ match, onPress }: { match: ShareMatch; onPress: () => void }): ReactNode {
  return (
    <PickRow label={match.kind === 'member' ? match.label : `${match.label}, ${match.note}`} checked={match.checked} role="checkbox" onPress={onPress}>
      {match.kind === 'member' ? <AgentAvatar seed={match.id} src={match.picture} size={AVATAR_SIZE.row} /> : <ShareGlyph name={KIND_ICON[match.kind]} />}
      <RowText text={match.label} />
    </PickRow>
  );
}

function emptyNote(chat: Chat, typed: boolean): string {
  if (!typed) return 'Nobody else is in this organization yet.';
  return chat.share ? 'No match. Type a full email address to invite someone from outside.' : 'No matching members or roles.';
}

function State({ chat, loaded, error, empty, typed }: { chat: Chat; loaded: boolean; error: Error | null; empty: boolean; typed: boolean }): ReactNode {
  if (loaded) return empty ? <PickNote text={emptyNote(chat, typed)} /> : null;
  return error === null ? <PickLoading /> : <PickNote danger text={`Could not read the members. ${queryError(error, 'metro.box did not answer.')}`} />;
}

interface SharePickerProps {
  chat: Chat;
  edit: ShareEdit;
  side: MenuSide;
  room: number;
  width: number;
}

export function SharePicker({ chat, edit, side, room, width }: SharePickerProps): ReactNode {
  const { data, error } = useOrganizationQuery();
  const roles = useRolesQuery().data ?? [];
  const [query, setQuery] = useState('');
  const [lead] = useState(() => edit.draft);
  const shown = shareMatches(chat, { members: data?.members ?? [], roles }, edit.draft, lead, query);
  const submit = (): void => {
    const [only, more] = shown;
    if (only === undefined || more !== undefined || query.trim() === '') return;
    edit.toggle(only);
    setQuery('');
  };
  return (
    <PickerFrame name="chat-share-search" placeholder={chat.share ? 'Search, or type an email address' : 'Search members and roles'} query={query} onQuery={setQuery} onSubmit={submit} side={side} room={room} width={width}>
      {shown.map((match) => <Match key={`${match.kind}:${match.id}`} match={match} onPress={() => { edit.toggle(match); }} />)}
      <State chat={chat} loaded={data !== undefined} error={error} empty={shown.length === 0} typed={query.trim() !== ''} />
    </PickerFrame>
  );
}
