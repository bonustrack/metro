import type { Chat } from '@metro-labs/client/api/chats';
import type { Organization } from '@metro-labs/client/api/organization';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { CHAT_FILTER_FIELDS, filterKey, tagKey, uniqueTags, type ChatFilter, type ChatFilterField, type ChatTagOptions } from '@metro-labs/core/chat-tags';
import { pickedOf, tagNames } from './chat-tags.js';

const DAY = 86_400_000;
const userKey = (id: string): string => `user:${id}`;
const agentKey = (id: string): string => `agent:${id}`;
const membersOf = (chat: Chat): string[] => [...chat.agents.map(agentKey), userKey(chat.createdBy), ...chat.members.map(userKey), ...chat.guests.map((guest) => userKey(guest.id))];

export function toggleFilter(filters: ChatFilter[], field: ChatFilterField, value: string, exclude = false): ChatFilter[] {
  const same = (one: ChatFilter): boolean => one.field === field && (field === 'activity' || filterKey(field, one.value) === filterKey(field, value));
  const picked = filters.find(same);
  const rest = filters.filter((one) => !same(one));
  if (field === 'activity' ? value === 'all' : picked !== undefined && (picked.exclude === true) === exclude) return rest;
  return [...rest, { field, value, ...(exclude ? { exclude } : {}) }];
}

function hasValues(chat: Chat, drafts: ReadonlySet<string>): string[] {
  const values = [];
  if (chat.tags.labels.length > 0) values.push('label');
  if (drafts.has(chat.id)) values.push('draft');
  return values;
}

export function filteredChats(chats: Chat[], filters: ChatFilter[], now: number, drafts: ReadonlySet<string>): Chat[] {
  if (filters.length === 0) return chats;
  const activity = filters.find((one) => one.field === 'activity');
  const cutoff = activity === undefined ? 0 : now - Number.parseInt(activity.value, 10) * DAY;
  const tests = CHAT_FILTER_FIELDS.flatMap((field) => {
    const picked = filters.filter((one) => one.field === field);
    if (picked.length === 0) return [];
    const keys = (exclude: boolean): Set<string> => new Set(picked.filter((one) => (one.exclude === true) === exclude).map((one) => filterKey(field, one.value)));
    const include = keys(false);
    const exclude = keys(true);
    return [(chat: Chat): boolean => {
      const values = field === 'member' ? membersOf(chat) : field === 'has' ? hasValues(chat, drafts) : pickedOf(chat.tags, field).map(tagKey);
      return (include.size === 0 || values.some((key) => include.has(key))) && !values.some((key) => exclude.has(key));
    }];
  });
  return chats.filter((chat) => {
    const time = chat.updatedAt || chat.createdAt;
    return (time === 0 || time >= cutoff) && tests.every((test) => test(chat));
  });
}

interface Option {
  value: string;
  label: string;
  email?: string | null;
  picture?: string | null;
}

function memberNames(chats: Chat[], org?: Organization, servers?: Server[]): Map<string, Option> {
  const names = new Map<string, Option>();
  for (const server of servers ?? []) {
    const value = agentKey(server.id);
    names.set(value, { value, label: serverLabel(server), picture: server.avatar });
  }
  for (const chat of chats) for (const guest of chat.guests) names.set(userKey(guest.id), { value: userKey(guest.id), label: guest.email });
  for (const person of org?.members ?? []) {
    const value = userKey(person.userId);
    names.set(value, { value, label: person.name ?? person.email ?? person.userId, email: person.email, picture: person.picture });
  }
  return names;
}

function memberOptions(chats: Chat[], saved: string[], me: string | null, org?: Organization, servers?: Server[]): Option[] {
  const names = memberNames(chats, org, servers);
  const ids = new Set([...chats.flatMap(membersOf), ...saved]);
  const options = [...ids].map((value) => names.get(value) ?? { value, label: value });
  const self = me === null ? null : userKey(me);
  const others = options.filter((one) => one.value !== self).sort((a, b) => a.label.localeCompare(b.label));
  return self === null ? others : [{ ...names.get(self), value: self, label: '@me' }, ...others];
}

export function filterOptions(field: Exclude<ChatFilterField, 'activity'>, chats: Chat[], tags: ChatTagOptions, saved: string[], me: string | null, org?: Organization, servers?: Server[]): Option[] {
  if (field === 'member') return memberOptions(chats, saved, me, org, servers);
  if (field === 'has') return [{ value: 'label', label: 'Label' }, { value: 'draft', label: 'Draft' }];
  const names = uniqueTags([...tagNames(tags, field), ...chats.flatMap((chat) => pickedOf(chat.tags, field)), ...saved]);
  return names.map((value) => ({ value, label: value }));
}
