import { describe, expect, test } from 'bun:test';
import { isMarkdown, skillDoc, staysInSkill, viewTabs } from '../src/lib/skill-preview.ts';

const SKILL = `---
name: bottleneck-breaker
description: >
  Find the slowest step
  and fix it.
allowed-tools: [Read, Grep]
license: MIT
metadata:
  author: Less
  version: 2
argument-hint:
user-invocable: false
---
# Bottleneck breaker

Measure first.
`;

describe('the front matter of a skill file', () => {
  test('is read as keys and values in their order, and the body is what follows it', () => {
    expect(skillDoc(SKILL)).toEqual({
      kind: 'meta',
      rows: [
        { key: 'name', value: 'bottleneck-breaker' },
        { key: 'description', value: 'Find the slowest step and fix it.' },
        { key: 'allowed-tools', value: 'Read, Grep' },
        { key: 'license', value: 'MIT' },
        { key: 'metadata', value: 'author: Less\nversion: 2' },
        { key: 'argument-hint', value: 'Empty' },
        { key: 'user-invocable', value: 'false' },
      ],
      body: '# Bottleneck breaker\n\nMeasure first.\n',
    });
  });

  test('keeps the line breaks of a literal block and reads Windows line ends', () => {
    expect(skillDoc('---\r\nname: x\r\ndescription: |\r\n  One.\r\n  Two.\r\n---\r\nBody')).toEqual({
      kind: 'meta',
      rows: [
        { key: 'name', value: 'x' },
        { key: 'description', value: 'One.\nTwo.' },
      ],
      body: 'Body',
    });
  });

  test('is absent when the file does not start with a --- line, and the whole text is the body', () => {
    expect(skillDoc('# Notes\n\n---\nname: x\n---\n')).toEqual({ kind: 'plain', body: '# Notes\n\n---\nname: x\n---\n' });
    expect(skillDoc('')).toEqual({ kind: 'plain', body: '' });
  });

  test('that does not parse, or is not keys and values, is kept as written with the body after it', () => {
    expect(skillDoc('---\nname: [unclosed\n---\nBody')).toEqual({ kind: 'broken', raw: 'name: [unclosed', body: 'Body' });
    expect(skillDoc('---\n- a\n- b\n---\nBody')).toEqual({ kind: 'broken', raw: '- a\n- b', body: 'Body' });
    expect(skillDoc('---\nname: a\nname: b\n---\n')).toEqual({ kind: 'broken', raw: 'name: a\nname: b', body: '' });
  });

  test('built to blow up is kept as written, and a __proto__ key is an ordinary row', () => {
    const name = (at: number): string => String.fromCharCode(97 + at);
    const bomb = ['a: &a [x, x, x, x, x, x, x, x, x]', ...Array.from({ length: 9 }, (_, at) => `${name(at + 1)}: &${name(at + 1)} [${Array.from({ length: 9 }, () => `*${name(at)}`).join(', ')}]`)].join('\n');
    expect(skillDoc(`---\n${bomb}\n---\nBody`).kind).toBe('broken');
    expect(skillDoc(`---\ndeep: ${'['.repeat(20000)}${']'.repeat(20000)}\n---\nBody`).kind).toBe('broken');
    expect(skillDoc('---\n__proto__: evil\nname: x\n---\n')).toEqual({ kind: 'meta', rows: [{ key: '__proto__', value: 'evil' }, { key: 'name', value: 'x' }], body: '' });
  });
});

describe('the preview of a skill file', () => {
  test('is offered for Markdown files only', () => {
    expect(['SKILL.md', 'docs/guide.MD', 'notes.markdown'].every(isMarkdown)).toBe(true);
    expect(['run.sh', 'data.json', 'md', 'README.md.txt'].some(isMarkdown)).toBe(false);
  });

  test('draws a link inside the skill as plain text, since the page cannot open it, and keeps web links', () => {
    expect(['reference.md', './forms/FORMS.md', '/scripts/run.sh', '#usage'].every(staysInSkill)).toBe(true);
    expect(['https://example.com', 'mailto:a@b.c', '//cdn.example.com/x'].some(staysInSkill)).toBe(false);
  });

  test('names its second view Edit for an admin of an editable skill, Source for everyone else', () => {
    expect(viewTabs(true).map((tab) => tab.label)).toEqual(['Preview', 'Edit']);
    expect(viewTabs(false).map((tab) => tab.label)).toEqual(['Preview', 'Source']);
  });
});
