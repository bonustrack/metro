import type { ChatPart } from '@metro-labs/core/chat';
import { chatLinkSpans, retitled } from '@metro-labs/core/chat-links';
import { chatsOpenTo } from '../db/chats.js';
import type { Database } from '../db/client.js';
import { withWorkers } from './worker-views.js';
import { openTitle, type ChatKeys, type MessageView } from './model.js';

export interface LinkReader {
  owner: string;
  user: string | null;
}

const partTexts = (parts: readonly ChatPart[]): string[] => parts.flatMap((part) => (part.type === 'text' ? [part.text] : []));

const wroteTo = (view: MessageView): string[] => (view.event?.kind === 'wrote' ? [view.event.to] : []);

const textsOf = (view: MessageView): string[] => [...(view.text === null ? [] : [view.text]), ...(view.via === undefined ? [] : [view.via]), ...wroteTo(view), ...partTexts(view.reply?.parts ?? [])];

const namesChat = (view: MessageView): boolean => textsOf(view).some((text) => chatLinkSpans(text).length > 0);

async function titlesFor(db: Database, keys: ChatKeys, reader: LinkReader, views: readonly MessageView[]): Promise<Map<string, string>> {
  if (reader.user === null) return new Map();
  const ids = [...new Set(views.flatMap(textsOf).flatMap((text) => chatLinkSpans(text).map((link) => link.id)))];
  const rows = await chatsOpenTo(db, reader.owner, reader.user, ids);
  return new Map(rows.map((row) => [row.id, openTitle(keys, row)]));
}

const shownTo = (view: MessageView, titles: ReadonlyMap<string, string>): MessageView => ({
  ...view,
  text: view.text === null ? null : retitled(view.text, titles),
  ...(view.via === undefined ? {} : { via: retitled(view.via, titles) }),
  ...(view.event?.kind === 'wrote' ? { event: { ...view.event, to: retitled(view.event.to, titles) } } : {}),
  reply: view.reply === null ? null : { ...view.reply, parts: view.reply.parts.map((part) => (part.type === 'text' ? { ...part, text: retitled(part.text, titles) } : part)) },
});

export async function withTitles(db: Database, keys: ChatKeys, reader: LinkReader, stored: MessageView[]): Promise<MessageView[]> {
  const views = await withWorkers(db, keys, reader.owner, stored);
  const naming = views.filter(namesChat);
  if (naming.length === 0) return views;
  const titles = await titlesFor(db, keys, reader, naming);
  return views.map((view) => (namesChat(view) ? shownTo(view, titles) : view));
}
