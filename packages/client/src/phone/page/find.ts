import { clean, nameOf, plain, roleOf } from './dom.js';
import { outlineOf, type Line } from './outline.js';
import { refOf, type PageState } from './state.js';

const MATCHES = 20;
const FILLER = new Set(['the', 'a', 'an', 'to', 'for', 'of', 'in', 'on', 'with', 'that', 'this', 'and', 'or']);
const KINDS: Record<string, string[]> = {
  button: ['button', 'clickable'], link: ['link'], field: ['textbox', 'number', 'searchbox'], input: ['textbox', 'number', 'searchbox'], box: ['checkbox', 'textbox', 'searchbox'],
  textbox: ['textbox', 'searchbox'], dropdown: ['select', 'combobox'], select: ['select', 'combobox'], checkbox: ['checkbox', 'switch'], toggle: ['switch', 'checkbox'],
  switch: ['switch', 'checkbox'], radio: ['radio'], tab: ['tab'], menu: ['menuitem', 'combobox'], option: ['option', 'radio', 'menuitem'], slider: ['slider'], date: ['date', 'datetime-local'],
};

interface Candidate {
  text: string;
  role: string;
  hay: string;
}

const wordsOf = (text: string): string[] => plain(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '' && !FILLER.has(word));

function candidates(state: PageState, lines: Line[]): Candidate[] {
  return lines.flatMap(({ text, el, tokens }) => (tokens.length > 0
    ? tokens.map((token) => ({ text: token.text, role: token.role, hay: plain(`${nameOf(token.el, 400)} ${token.text}`) }))
    : [{ text: `[${refOf(state, el)} ${roleOf(el) || 'text'}] ${clean(text, 200)}`, role: 'text', hay: plain(text) }]));
}

export function find(state: PageState, query: string): string {
  const words = wordsOf(query);
  if (words.length === 0) return 'Say what to find with at least one word.';
  const kinds = words.filter((word) => KINDS[word] !== undefined);
  const rest = words.filter((word) => KINDS[word] === undefined);
  const wanted = rest.length > 0 ? rest : words;
  const phrase = rest.join(' ');
  const scored = candidates(state, outlineOf(state, 'all').lines).map((one) => {
    const hits = wanted.filter((word) => one.hay.includes(word) || (rest.length === 0 && KINDS[word]?.includes(one.role) === true)).length;
    const kind = kinds.some((word) => KINDS[word]?.includes(one.role) === true);
    return { one, share: hits / wanted.length, score: hits * 10 + (kind ? 8 : 0) + (one.hay.includes(phrase) ? 5 : 0) + (one.role === 'text' ? 0 : 1) - Math.min(4, one.hay.length / 100) };
  }).sort((a, b) => b.score - a.score);
  const full = scored.filter(({ share }) => share === 1);
  if (full.length > 0) return `${String(full.length)} found${full.length > MATCHES ? `, the first ${String(MATCHES)} are shown` : ''}:\n${full.slice(0, MATCHES).map(({ one }) => one.text).join('\n')}`;
  const near = scored.filter(({ share }) => share >= 0.5).slice(0, 5);
  return near.length > 0 ? `No exact match. Closest:\n${near.map(({ one }) => one.text).join('\n')}` : 'Nothing on the page matches those words. Try fewer or other words, in the language of the page, or scroll if it loads more as you go.';
}
