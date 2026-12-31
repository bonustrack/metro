export interface ChatLink {
  id: string;
  title: string;
  url: string;
}

export interface ChatLinkSpan extends ChatLink {
  start: number;
  end: number;
}

export const CLOSED_CHAT = 'a chat you cannot open';
export const SOME_CHAT = 'another chat';

const SITE = 'https://metro.box/';
const HASH = '#\\/[A-Za-z0-9_-]{1,64}\\/chat\\/([A-Za-z0-9_-]{11})(?:\\/message\\/([A-Za-z0-9_-]{11}))?';
const URL = `https:\\/\\/metro\\.box\\/${HASH}`;
const TOKEN = new RegExp(`\\[#([^[\\]\\n]{1,200})\\]\\((${URL})\\)`, 'g');
const ONLY_URL = new RegExp(`^${URL}$`);
const UNSAFE = /[[\]()`\\]/g;

export const chatLinkLabel = (title: string): string => title.replace(UNSAFE, '').replace(/\s+/g, ' ').trim().replace(/^#+/, '').trim() || 'chat';

const token = (title: string, url: string): string => `[#${chatLinkLabel(title)}](${url})`;

export const chatLink = (hash: string, title: string): string => token(title, `${SITE}${hash}`);

export const chatOfUrl = (url: string): string | null => ONLY_URL.exec(url)?.[1] ?? null;

export const messageOfUrl = (url: string): string | null => ONLY_URL.exec(url)?.[2] ?? null;

export function chatLinkSpans(text: string): ChatLinkSpan[] {
  if (!text.includes('](https://metro.box/')) return [];
  return [...text.matchAll(TOKEN)].map((found) => ({ title: found[1] ?? '', url: found[2] ?? '', id: found[3] ?? '', start: found.index, end: found.index + found[0].length }));
}

export function withChatLinks(text: string, show: (link: ChatLink) => string): string {
  let out = '';
  let at = 0;
  for (const span of chatLinkSpans(text)) {
    out += text.slice(at, span.start) + show(span);
    at = span.end;
  }
  return out + text.slice(at);
}

export const retitled = (text: string, titles: ReadonlyMap<string, string>): string =>
  withChatLinks(text, ({ id, url }) => {
    const title = titles.get(id);
    return title === undefined ? CLOSED_CHAT : token(title, url);
  });

export interface ChatWroteEvent {
  kind: 'wrote';
  to: string;
}

const LINK_MAX = 400;

const wholeLink = (text: string): boolean => {
  const [span] = chatLinkSpans(text);
  return span?.start === 0 && span.end === text.length;
};

export const chatLinkOf = (raw: unknown): string | null => (typeof raw === 'string' && raw.length <= LINK_MAX && (raw === CLOSED_CHAT || wholeLink(raw)) ? raw : null);

export function chatWroteOf(raw: Record<string, unknown>): ChatWroteEvent | null {
  const to = raw.kind === 'wrote' ? chatLinkOf(raw.to) : null;
  return to === null ? null : { kind: 'wrote', to };
}
