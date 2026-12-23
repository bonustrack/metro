import type { Chat } from '@metro-labs/client/api/chats';
import type { Organization } from '@metro-labs/client/api/organization';
import { agentSeed, serverLabel, type Server } from '@metro-labs/client/api/servers';
import { CHAT_LIST_FIELDS, type ChatListField } from '@metro-labs/core/chat-tags';

export const CHAT_FIELD_LABELS: Record<ChatListField, string> = {
  members: 'Members',
  project: 'Project',
  status: 'Status',
  labels: 'Labels',
  priority: 'Priority',
  avatar: 'Avatar',
  lastMessage: 'Last message',
};

const MAX_VISIBLE_LABELS = 2;

export interface ChatMemberFace {
  key: string;
  seed: string;
  name: string;
  avatar: string | null;
}

export type VisibleChatField =
  | { id: 'members'; label: string; people: ChatMemberFace[] }
  | { id: 'labels'; label: string; labels: string[] }
  | { id: 'project' | 'status' | 'priority'; label: string; value: string };

export interface ChatRowPreview {
  prefix?: string;
  text: string;
}

export const hasChatField = (fields: readonly ChatListField[] | undefined, field: ChatListField): boolean =>
  fields !== undefined && fields.includes(field);

export function toggleChatField(fields: readonly ChatListField[] | undefined, field: ChatListField): ChatListField[] {
  const active = new Set(fields ?? []);
  if (active.has(field)) active.delete(field);
  else active.add(field);
  return CHAT_LIST_FIELDS.filter((known) => active.has(known));
}

function visibleLabels(labels: readonly string[]): string[] {
  const shown = labels.slice(0, MAX_VISIBLE_LABELS);
  const overflow = labels.length - shown.length;
  return overflow > 0 ? [...shown, `+${String(overflow)}`] : shown;
}

export function chatAgentFace(chat: Pick<Chat, 'agent'>, servers?: readonly Server[]): { seed: string; name: string; avatar: string | null } {
  const server = servers?.find((one) => one.id === chat.agent);
  return {
    seed: server === undefined ? chat.agent : agentSeed(server),
    name: server === undefined ? 'Agent' : serverLabel(server),
    avatar: server?.avatar ?? null,
  };
}

function memberFaces(chat: Chat, org?: Organization, servers?: readonly Server[]): ChatMemberFace[] {
  const faces: ChatMemberFace[] = [];
  const seen = new Set<string>();
  const add = (face: ChatMemberFace): void => {
    if (seen.has(face.key)) return;
    seen.add(face.key);
    faces.push(face);
  };
  if (chat.agent !== '') {
    const agent = chatAgentFace(chat, servers);
    add({ key: `agent:${chat.agent}`, seed: agent.seed, name: agent.name, avatar: agent.avatar });
  }
  const byUser = new Map((org?.members ?? []).map((member) => [member.userId, member]));
  const addUser = (id: string, fallback?: string): void => {
    if (id === '') return;
    const person = byUser.get(id);
    add({ key: `user:${id}`, seed: id, name: person?.name ?? person?.email ?? fallback ?? id, avatar: person?.picture ?? null });
  };
  addUser(chat.createdBy);
  for (const id of chat.members) addUser(id);
  for (const guest of chat.guests) addUser(guest.id, guest.email);
  return faces;
}

function tagField(id: 'project' | 'status' | 'priority', raw: string | null): VisibleChatField[] {
  const value = raw?.trim() ?? '';
  return value === '' ? [] : [{ id, label: CHAT_FIELD_LABELS[id], value }];
}

function rowFieldOf(id: ChatListField, chat: Chat, org?: Organization, servers?: readonly Server[]): VisibleChatField[] {
  if (id === 'avatar' || id === 'lastMessage') return [];
  if (id === 'members') {
    const people = memberFaces(chat, org, servers);
    return people.length === 0 ? [] : [{ id, label: CHAT_FIELD_LABELS[id], people }];
  }
  if (id === 'labels') {
    const labels = visibleLabels(chat.tags.labels);
    return labels.length === 0 ? [] : [{ id, label: CHAT_FIELD_LABELS[id], labels }];
  }
  return tagField(id, chat.tags[id]);
}

export function visibleChatRowFields(chat: Chat, fields: readonly ChatListField[] | undefined, org?: Organization, servers?: readonly Server[]): VisibleChatField[] {
  if (fields === undefined || fields.length === 0) return [];
  return CHAT_LIST_FIELDS.flatMap((id) => (fields.includes(id) ? rowFieldOf(id, chat, org, servers) : []));
}

function senderLabelOf(chat: Chat, author: string | null, org?: Organization): string | null {
  if (author === null) return null;
  const member = org?.members.find((one) => one.userId === author);
  if (member !== undefined) return member.name ?? member.email ?? null;
  return chat.guests.find((one) => one.id === author)?.email ?? null;
}

function lastMessageSender(chat: Chat, me: string | null, org?: Organization, servers?: readonly Server[]): string | null {
  const last = chat.lastMessage;
  if (last === undefined || last === null) return null;
  if (last.role === 'assistant') {
    const server = servers?.find((one) => one.id === chat.agent);
    return server === undefined ? null : serverLabel(server);
  }
  if (me !== null && last.author === me) return 'You';
  return senderLabelOf(chat, last.author, org);
}

export function chatRowPreview(chat: Chat, draft: string | undefined, me: string | null, org?: Organization, servers?: readonly Server[]): ChatRowPreview {
  const trimmed = draft?.trim() ?? '';
  if (trimmed !== '') return { prefix: 'Draft:', text: trimmed };
  const text = chat.lastMessage?.text ?? '';
  if (text === '') return { text: '' };
  const sender = lastMessageSender(chat, me, org, servers);
  return { text: sender === null ? text : `${sender}: ${text}` };
}
