import { createContext } from 'react';
import { SKILL_NAME } from '@metro-labs/core/skill-source';
import type { SkillChoice } from '@metro-labs/client/api/chat-skills';
import { codeSpans, inCode, plainMarkdown } from './mention-menu.js';
import type { Span } from './skill-menu.js';

export type SkillLinks = ReadonlyMap<string, string>;

export interface SkillSpan extends Span {
  name: string;
}

export const SKILL_HREF = 'skill:';

const RUN = /(^|\s)\/(\S+)/g;
const TRAIL = /[.,;:!?)\]*_~'"]+$/;
const SKILL_ID = /^[A-Za-z0-9_-]{1,64}$/;

const NO_LINKS: SkillLinks = new Map();

export const SkillLinksContext = createContext<SkillLinks>(NO_LINKS);

export function skillSpans(text: string): SkillSpan[] {
  const code = codeSpans(text);
  const spans: SkillSpan[] = [];
  for (const found of text.matchAll(RUN)) {
    const start = found.index + (found[1]?.length ?? 0);
    const name = (found[2] ?? '').replace(TRAIL, '');
    if (SKILL_NAME.test(name) && !inCode(code, start)) spans.push({ start, end: start + 1 + name.length, name });
  }
  return spans;
}

export const mayNameSkill = (texts: readonly (string | null)[]): boolean => texts.some((text) => text !== null && text.includes('/') && skillSpans(text).length > 0);

export function skillLinksOf(choices: readonly SkillChoice[] | undefined): SkillLinks {
  if (choices === undefined) return NO_LINKS;
  return new Map(choices.flatMap((choice) => (choice.id !== null && SKILL_ID.test(choice.id) ? [[choice.name, choice.id] as const] : [])));
}

export function skillMarkdown(text: string, links: SkillLinks): string {
  if (links.size === 0) return text;
  let out = '';
  let at = 0;
  for (const span of skillSpans(text)) {
    const id = links.get(span.name);
    if (id === undefined) continue;
    out += `${text.slice(at, span.start)}[/${plainMarkdown(span.name)}](${SKILL_HREF}${id})`;
    at = span.end;
  }
  return out + text.slice(at);
}

export function skillOfHref(href: string): string | null {
  if (!href.startsWith(SKILL_HREF)) return null;
  const id = href.slice(SKILL_HREF.length);
  return SKILL_ID.test(id) ? id : null;
}
