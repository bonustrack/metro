import { describe, expect, test } from 'bun:test';
import { MCP_DESCRIPTION_MAX, skillUseOf } from '@metro-labs/core/skill-use';
import { skillFileRequestOf, skillRequestOf } from '../src/mcp-server-protocol.ts';
import { SKILL_LISTING_MAX, skillListing, skillTools } from '../src/mcp-server-tools.ts';
import { skillSaveTool } from '../src/skill-save-tool.ts';

const skill = (i: number, description: string): { name: string; description: string } => ({ name: `skill-number-${String(i).padStart(2, '0')}`, description });

describe('the two skill tools', () => {
  test('are skill and skill_file, both read-only, and skill is always loaded', () => {
    const [load, file] = skillTools([{ name: 'report', description: 'Write the weekly report.' }]);
    expect([load?.name, file?.name]).toEqual(['skill', 'skill_file']);
    expect(load?._meta).toEqual({ 'anthropic/alwaysLoad': true });
    expect(file?._meta).toBeUndefined();
    for (const tool of [load, file]) expect(tool?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(load?.description).toContain("This agent's skills:\nreport: Write the weekly report.");
    expect(load?.description).toContain('save a script to a file before you run it');
    expect(file?.inputSchema).toMatchObject({ required: ['name', 'path'], properties: { revision: { type: 'integer' } } });
  });

  test('say so when no skill is listed for the model', () => {
    expect(skillTools([])[0]?.description).toContain('No skill of this agent is listed here; a person may still ask for one by name.');
  });

  test("list Metro's own skills first, say they are Metro's, and name Metro only when they are given", () => {
    const builtins = [{ name: 'stage', description: 'Stage channels.' }, { name: 'memory', description: 'Long-term memory.' }];
    const description = skillTools([{ name: 'report', description: 'Write the weekly report.' }], builtins)[0]?.description ?? '';
    expect(description).toStartWith("Load one of this agent's skills: instructions its organization wrote on metro.box, or Metro's own, for a kind of task");
    expect(description).toEndWith("This agent's skills: stage and memory are Metro's own, read only.\nstage: Stage channels.\nmemory: Long-term memory.\nreport: Write the weekly report.");
    expect(skillTools([], builtins)[0]?.description).toContain("This agent's skills: stage and memory are Metro's own, read only.\nstage: Stage channels.");
    expect(skillTools([{ name: 'report', description: 'x' }])[0]?.description).toStartWith("Load one of this agent's skills: instructions its organization wrote on metro.box for a kind of task");
  });
});

describe('skill_save', () => {
  test('writes without destroying, is marked for every box to forward, and its description fits 2,048 characters', () => {
    const tool = skillSaveTool();
    expect(tool.name).toBe('skill_save');
    expect(tool._meta).toEqual({ 'box.metro/forward': true });
    expect(tool.annotations).toEqual({ title: 'Save a skill', readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    expect(tool.description.length).toBeLessThan(2048);
    expect(tool.description).toContain('in every session of this agent, and in the "/" list of metro.box chats, right away');
    expect(tool.inputSchema).toMatchObject({ required: ['name'], additionalProperties: false, properties: { files: { items: { required: ['path', 'text'], additionalProperties: false } } } });
  });

  test("the skill tool points an agent and an admin to it, never another person's key", () => {
    expect(skillTools([])[0]?.description).toContain('To make or change a skill of this agent, save it with skill_save.');
    expect(skillTools([], [], true)[0]?.description).not.toContain('skill_save');
    expect(skillTools([], [], true, true)[0]?.description).toContain('To make a skill of your organization, or change one, save it with skill_save.');
  });

  test("an admin's description fits too, and never speaks of this agent", () => {
    const tool = skillSaveTool('admin');
    expect(tool.description.length).toBeLessThan(2048);
    expect(tool.description).not.toContain('this agent');
    expect(tool.inputSchema).toEqual(skillSaveTool().inputSchema);
  });
});

describe('skill tools for a person', () => {
  test("a person's own key reads the skills shared with them, never this agent's", () => {
    const [load, file] = skillTools([{ name: 'report', description: 'Write the weekly report.' }], [], true);
    expect(load?.description).toStartWith('Load one of the skills your organization shares with you: instructions your organization wrote on metro.box for a kind of task');
    expect(load?.description).toEndWith('The skills shared with you:\nreport: Write the weekly report.');
    expect(file?.description).toStartWith('Read one file of a skill shared with you:');
    expect(skillTools([], [], true)[0]?.description).toContain('No skill shared with you is listed here; you may still ask for one by name.');
    for (const tool of skillTools([{ name: 'report', description: 'x' }], [], true)) expect(tool.description).not.toContain('this agent');
  });
});

describe('the skill listing', () => {
  test('keeps every description whole while they fit, on one line each', () => {
    expect(skillListing([skill(1, 'First\n  line'), skill(2, 'Second')])).toBe('skill-number-01: First line\nskill-number-02: Second');
  });

  test('cuts the longest descriptions, never a name, to stay within about 8,000 characters', () => {
    const skills = [...Array.from({ length: 63 }, (_, i) => skill(i, `${'Long description '.repeat(60)}end`)), skill(63, 'Short one')];
    const listing = skillListing(skills);
    expect(listing.length).toBeLessThanOrEqual(SKILL_LISTING_MAX);
    expect(listing.length).toBeGreaterThan(SKILL_LISTING_MAX - 200);
    const lines = listing.split('\n');
    expect(lines.map((line) => line.split(':')[0])).toEqual(skills.map((one) => one.name));
    expect(lines[0]?.endsWith('…')).toBe(true);
    expect(lines[63]).toBe('skill-number-63: Short one');
  });

  test('keeps every name when even the names alone pass the budget', () => {
    const skills = Array.from({ length: 64 }, (_, i) => skill(i, 'A description'));
    expect(skillListing(skills, 100).split('\n')).toEqual(skills.map((one) => one.name));
  });

  test('a full listing of the longest names fits whole in the description limit a box gives Claude Code', () => {
    const skills = Array.from({ length: 64 }, (_, i) => ({ name: `${'n'.repeat(61)}-${String(i).padStart(2, '0')}`, description: 'd'.repeat(1024) }));
    const [tool] = skillTools(skills);
    expect(tool?.description.length).toBeGreaterThan(SKILL_LISTING_MAX);
    expect(tool?.description.length).toBeLessThanOrEqual(MCP_DESCRIPTION_MAX);
  });
});

describe('reading skill calls', () => {
  test('skill takes a name and optional text arguments', () => {
    expect(skillRequestOf({ name: 'report' })).toEqual({ name: 'report' });
    expect(skillRequestOf({ name: 'report', arguments: 'for March' })).toEqual({ name: 'report', arguments: 'for March' });
    expect(() => skillRequestOf({})).toThrow('skill needs "name"');
    expect(() => skillRequestOf({ name: 'report', arguments: 3 })).toThrow('arguments must be text');
    expect(() => skillRequestOf({ name: 'x'.repeat(65) })).toThrow('skill needs "name"');
  });

  test('skill_file takes a name, a path and an optional revision number', () => {
    expect(skillFileRequestOf({ name: 'report', path: 'scripts/run.sh' })).toEqual({ name: 'report', path: 'scripts/run.sh' });
    expect(skillFileRequestOf({ name: 'report', path: 'a.md', revision: 3 })).toEqual({ name: 'report', path: 'a.md', revision: 3 });
    expect(() => skillFileRequestOf({ name: 'report' })).toThrow('skill_file needs "path"');
    for (const revision of [0, 1.5, '2', -1]) expect(() => skillFileRequestOf({ name: 'report', path: 'a.md', revision })).toThrow('revision must be');
  });

  test('the thread and who asked come from _meta, and only known values count', () => {
    expect(skillUseOf({})).toEqual({ thread: null, by: 'model' });
    expect(skillUseOf({ _meta: { 'box.metro/thread': 'worker', 'box.metro/by': 'person' } })).toEqual({ thread: 'worker', by: 'person' });
    expect(skillUseOf({ _meta: { 'box.metro/thread': 'side', 'box.metro/by': 'robot' } })).toEqual({ thread: null, by: 'model' });
  });
});
