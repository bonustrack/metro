import { describe, expect, test } from 'bun:test';
import type { ChatPart } from '@metro-labs/core/chat';
import type { SkillChoice } from '@metro-labs/client/api/chat-skills';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { routeHash } from '@metro-labs/client/route';
import { holdsSkillStep, mayLinkSkills, mayNameSkill, skillLinksOf, skillMarkdown, skillOfHref, skillSpans, skillStepPage } from '../src/lib/skill-links.ts';

const CHOICES: SkillChoice[] = [
  { id: 'skill000001', name: 'bottleneck-breaker', description: 'Find the slow step.' },
  { id: 'skill000002', name: 'a--b', description: '' },
  { id: null, name: 'stage', description: "Metro's own." },
  { id: 'bad id)', name: 'broken', description: '' },
];
const LINKS = skillLinksOf(CHOICES);

describe('the skills a chat message can link', () => {
  test("are the agent's organization skills by name, never Metro's own or an id that cannot be a skill id", () => {
    expect([...LINKS]).toEqual([
      ['bottleneck-breaker', 'skill000001'],
      ['a--b', 'skill000002'],
    ]);
    expect(skillLinksOf(undefined).size).toBe(0);
  });
});

describe('a skill in a message', () => {
  test('links to its page when the agent has that skill, at the start or after a space or a new line', () => {
    expect(skillMarkdown('/bottleneck-breaker look at the build', LINKS)).toBe('[/bottleneck\\-breaker](skill:skill000001) look at the build');
    expect(skillMarkdown('please run\n/bottleneck-breaker.', LINKS)).toBe('please run\n[/bottleneck\\-breaker](skill:skill000001).');
    expect(skillMarkdown('try /bottleneck-breaker, then /bottleneck-breaker', LINKS)).toBe('try [/bottleneck\\-breaker](skill:skill000001), then [/bottleneck\\-breaker](skill:skill000001)');
    expect(skillMarkdown('**use /bottleneck-breaker**', LINKS)).toBe('**use [/bottleneck\\-breaker](skill:skill000001)**');
  });

  test("stays plain text for a skill the agent does not have, Metro's own, or while the list is not loaded", () => {
    expect(skillMarkdown('/unknown-skill now', LINKS)).toBe('/unknown-skill now');
    expect(skillMarkdown('/stage the release', LINKS)).toBe('/stage the release');
    expect(skillMarkdown('/bottleneck-breaker', new Map())).toBe('/bottleneck-breaker');
  });

  test('is left alone inside code', () => {
    expect(skillMarkdown('run `/bottleneck-breaker` then /bottleneck-breaker', LINKS)).toBe('run `/bottleneck-breaker` then [/bottleneck\\-breaker](skill:skill000001)');
    expect(skillMarkdown('```\n/bottleneck-breaker\n```\n/bottleneck-breaker', LINKS)).toBe('```\n/bottleneck-breaker\n```\n[/bottleneck\\-breaker](skill:skill000001)');
  });

  test('is never part of a path, a longer word or a name no skill can have', () => {
    for (const text of ['a/bottleneck-breaker', '/bottleneck-breaker/run', '/usr/bin', '/bottleneck-breaker.md', '(/bottleneck-breaker)', '/Bottleneck-breaker', '/ bottleneck-breaker']) expect(skillMarkdown(text, LINKS)).toBe(text);
  });

  test('has its Markdown signs made plain, so the name shows as written', () => {
    expect(skillMarkdown('/a--b', LINKS)).toBe('[/a\\-\\-b](skill:skill000002)');
  });

  test('is found by the same rule that decides whether the list is read at all', () => {
    expect(skillSpans('go /bottleneck-breaker!')).toEqual([{ start: 3, end: 22, name: 'bottleneck-breaker' }]);
    expect(mayNameSkill(['hello', null, 'see /any-skill'])).toBe(true);
    expect(mayNameSkill(['a/b', '`/code`', null, 'https://example.com/path'])).toBe(false);
  });

  test('opens the skill page only from a link this page made', () => {
    expect(skillOfHref('skill:skill000001')).toBe('skill000001');
    expect(skillOfHref('skill:')).toBeNull();
    expect(skillOfHref('skill:../x')).toBeNull();
    expect(skillOfHref('https://example.com')).toBeNull();
  });
});

const step = (name: string, input: Record<string, unknown> | string): ChatPart => ({ type: 'tool', id: 't1', name, input: typeof input === 'string' ? input : JSON.stringify(input), result: null, ok: null });

describe('a loaded skill in a reply', () => {
  test('links its step row to the skill page only when the agent has that skill and the list has loaded', () => {
    const loaded = { name: 'mcp__metro__skill', input: JSON.stringify({ name: 'bottleneck-breaker', arguments: 'the build' }) };
    expect(skillStepPage(loaded, LINKS)).toBe(routeHash({ kind: 'org-skill', id: 'skill000001' }));
    expect(skillStepPage({ ...loaded, input: '{"name":"stage"}' }, LINKS)).toBeNull();
    expect(skillStepPage({ ...loaded, input: '{"name":"unknown-skill"}' }, LINKS)).toBeNull();
    expect(skillStepPage(loaded, new Map())).toBeNull();
    for (const other of [{ name: 'mcp__metro__skill_file', input: loaded.input }, { name: 'Skill', input: loaded.input }, { ...loaded, input: '' }, { ...loaded, input: '{"name":"Bad Name"}' }]) expect(skillStepPage(other, LINKS)).toBeNull();
  });

  test('makes the page read the skill list, which no message and no reply without a skill does', () => {
    const asked = (text: string | null): ChatMessage => ({ id: 'm1', seq: 1, role: 'user', author: null, replyTo: null, answeredBy: null, at: 1, text, files: [], reply: null });
    const answered = (parts: ChatPart[]): ChatMessage => ({ ...asked(null), id: 'm2', role: 'assistant', reply: { parts, state: 'done', error: null } });
    expect(holdsSkillStep([step('Bash', { command: 'ls' }), step('mcp__metro__skill', { name: 'weekly-report' })])).toBe(true);
    expect(holdsSkillStep([step('mcp__metro__skill', ''), step('Bash', { name: 'weekly-report' })])).toBe(false);
    expect(mayLinkSkills([asked('hello'), answered([step('mcp__metro__skill', { name: 'weekly-report' })])])).toBe(true);
    expect(mayLinkSkills([asked('see /weekly-report')])).toBe(true);
    expect(mayLinkSkills([asked('hello'), answered([step('Bash', { command: 'ls' }), { type: 'text', text: 'Run /weekly-report' }])])).toBe(false);
  });
});
