import { describe, expect, test } from 'bun:test';
import { applyTurnEvent, CHAT_FILE_MAX, chatFileOf, chatSentModelOf, chatFilesOf, chatLine, chatName, chatPartOf, chatReplyOf, chatTitleOf, fileNameOf, fileTypeOf, fitReply, turnEventOf, type ChatPart } from '../src/chat.ts';

describe('chat shapes', () => {
  test('a title is the first words of the message, on one line', () => {
    expect(chatTitleOf('  Plan the\n offsite  ')).toBe('Plan the offsite');
    expect(chatTitleOf('')).toBe('New chat');
    expect(chatTitleOf('x'.repeat(200))).toHaveLength(80);
  });

  test('the model a message was sent with is its id and one short line of text for its name, or nothing', () => {
    expect(chatSentModelOf({ id: 'gpt-6.3-astra', name: '  GPT-6.3\n Astra ', extra: 1 })).toEqual({ id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra' });
    expect(chatSentModelOf({ id: 'qwen3', name: 'Qwen3 通义 (preview)\u2028v2' })).toEqual({ id: 'qwen3', name: 'Qwen3 通义 (preview) v2' });
    for (const name of [undefined, null, 7, '', '   ', 'x'.repeat(129), 'GPT\u0000', 'Claude\u202Eevil', 'a\u200Bb', 'x\u2066y', 'bell\u0007']) expect(chatSentModelOf({ id: 'gpt-6', name })).toBeNull();
    for (const id of [undefined, 7, '', 'two words', 'x'.repeat(257), 'tab\tid', 'é']) expect(chatSentModelOf({ id, name: 'GPT' })).toBeNull();
    for (const bad of [undefined, null, 'GPT-6.3-Astra', ['gpt', 'GPT']]) expect(chatSentModelOf(bad)).toBeNull();
    expect(chatSentModelOf({ id: 'glm-5.3', name: 'GLM 5.3', provider: 'routeway' })).toEqual({ id: 'glm-5.3', name: 'GLM 5.3', provider: 'routeway' });
    for (const provider of [undefined, null, 7, '', 'Routeway', 'two words', 'x'.repeat(33), 'a\nb', '<b>']) expect(chatSentModelOf({ id: 'glm-5.3', name: 'GLM 5.3', provider })).toEqual({ id: 'glm-5.3', name: 'GLM 5.3' });
    expect(chatSentModelOf({ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', provider: 'codex', connection: 'connCodex01' })).toEqual({ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', provider: 'codex', connection: 'connCodex01' });
    for (const connection of [undefined, null, 7, '', 'short', 'connCodex012', 'conn/odex01', 'conn odex01']) expect(chatSentModelOf({ id: 'gpt-6.3-astra', name: 'GPT', connection })).toEqual({ id: 'gpt-6.3-astra', name: 'GPT' });
  });

  test('a reply is read strictly: an unknown part or state makes it unreadable', () => {
    expect(chatReplyOf({ parts: [{ type: 'text', text: 'hi' }], state: 'done', error: null })).toEqual({ parts: [{ type: 'text', text: 'hi' }], state: 'done', error: null });
    const notice = { type: 'text', text: 'Metro denied Bash.', notice: true };
    const joined = { type: 'text', text: 'Metro: the agent answers this message together with the next one, below.' };
    expect(chatReplyOf({ parts: [notice, joined], state: 'done', error: null })?.parts).toEqual([notice as ChatPart]);
    expect(chatReplyOf({ parts: [{ type: 'html', text: 'hi' }], state: 'done' })).toBeNull();
    expect(chatReplyOf({ parts: [], state: 'maybe' })).toBeNull();
    expect(chatReplyOf({ parts: [{ type: 'tool', id: 'a b', name: 'Bash', input: '' }], state: 'done' })).toBeNull();
  });

  test('events build the parts: a part sets, a delta appends to text only, an event out of range does nothing', () => {
    let parts: ChatPart[] = [];
    parts = applyTurnEvent(parts, { t: 'part', n: 0, part: { type: 'text', text: 'Hel' } });
    parts = applyTurnEvent(parts, { t: 'delta', n: 0, d: 'lo' });
    parts = applyTurnEvent(parts, { t: 'part', n: 1, part: { type: 'tool', id: 't1', name: 'Bash', input: '{}', result: null, ok: null } });
    parts = applyTurnEvent(parts, { t: 'delta', n: 1, d: 'ignored' });
    parts = applyTurnEvent(parts, { t: 'part', n: 5, part: { type: 'text', text: 'gap' } });
    expect(parts).toEqual([{ type: 'text', text: 'Hello' }, { type: 'tool', id: 't1', name: 'Bash', input: '{}', result: null, ok: null }]);
  });

  test('a thinking note is a text part flagged note: true, kept through the wire, the deltas and the shrinking', () => {
    expect(chatPartOf({ type: 'text', text: 'Checking the logs.', note: true })).toEqual({ type: 'text', text: 'Checking the logs.', note: true });
    for (const note of [false, 'true', 1, null, {}]) expect(chatPartOf({ type: 'text', text: 'x', note })).toEqual({ type: 'text', text: 'x' });
    expect(chatReplyOf({ parts: [{ type: 'text', text: 'a', note: true }], state: 'done', error: null })?.parts).toEqual([{ type: 'text', text: 'a', note: true }]);
    expect(turnEventOf({ t: 'part', n: 0, part: { type: 'text', text: '', note: true } })).toEqual({ t: 'part', n: 0, part: { type: 'text', text: '', note: true } });
    const parts = applyTurnEvent(applyTurnEvent([], { t: 'part', n: 0, part: { type: 'text', text: 'Look', note: true } }), { t: 'delta', n: 0, d: 'ing.' });
    expect(parts).toEqual([{ type: 'text', text: 'Looking.', note: true }]);
    const fitted = fitReply({ parts: [{ type: 'text', text: 'z'.repeat(5_000), note: true }], state: 'done', error: null }, 2_000);
    expect(fitted.parts[0]).toMatchObject({ type: 'text', note: true });
  });

  test('a part the wire spoils still holds its place, so the parts after it are not lost', () => {
    expect(turnEventOf({ t: 'part', n: 2, part: { type: 'tool', id: 'a b', name: 'Bash' } })).toEqual({ t: 'part', n: 2, part: { type: 'text', text: '' } });
    expect(turnEventOf({ t: 'part', n: 0, part: 'nope' })).toEqual({ t: 'part', n: 0, part: { type: 'text', text: '' } });
    expect(turnEventOf({ t: 'part', n: -1, part: { type: 'text', text: 'x' } })).toBeNull();
    expect(chatName('mcp__my server__do/it')).toBe('mcp__my_server__do_it');
    expect(chatName('')).toBe('_');
    expect(chatName('é'.repeat(200))).toHaveLength(128);
  });

  test('a turn event from the wire is checked', () => {
    expect(turnEventOf({ t: 'delta', n: 0, d: 'x' })).toEqual({ t: 'delta', n: 0, d: 'x' });
    expect(turnEventOf({ t: 'delta', n: -1, d: 'x' })).toBeNull();
    expect(turnEventOf({ t: 'done', state: 'stopped' })).toEqual({ t: 'done', state: 'stopped', error: null });
    expect(turnEventOf({ t: 'eval', code: '1' })).toBeNull();
  });

  test('a reply too large to keep is shrunk, tool output first, never above the limit', () => {
    const big = 'y'.repeat(3_000);
    const parts: ChatPart[] = Array.from({ length: 200 }, (_, i) => ({ type: 'tool', id: `t${String(i)}`, name: 'Bash', input: big, result: big, ok: true }));
    const fitted = fitReply({ parts: [...parts, { type: 'text', text: 'the end' }], state: 'done', error: null }, 100_000);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(100_000);
    expect(fitted.parts.at(-1)).toEqual({ type: 'text', text: 'the end' });
  });

  test('the limit counts UTF-8 bytes, so a reply in a non-Latin script still fits what metro.box keeps', () => {
    const fitted = fitReply({ parts: [{ type: 'text', text: '鉄道'.repeat(150_000) }], state: 'done', error: null }, 100_000);
    expect(new TextEncoder().encode(JSON.stringify(fitted)).length).toBeLessThanOrEqual(100_000);
  });

  test('a chat line stays one line for a line reader, whatever the text holds', () => {
    const value = { t: 'turn', prompt: 'a\u2028b\u2029c\nd\re\u0000f\u0085g' };
    const line = chatLine(value);
    const parts = line.split(/\r?\n|\r(?!\n)|\u2028|\u2029/);
    expect(parts).toEqual([line.slice(0, -1), '']);
    expect(JSON.parse(parts[0] ?? '')).toEqual(value);
  });

  test('a file name never carries a path, a control or invisible character, and stays short', () => {
    expect(fileNameOf('../../etc/passwd')).toBe('.. .. etc passwd');
    expect(fileNameOf('C:\\temp\\x.txt')).toBe('C: temp x.txt');
    expect(fileNameOf('a\u0000b\u202Ec\u2028d.png')).toBe('a b c d.png');
    expect(fileNameOf('..')).toBeNull();
    expect(fileNameOf('   ')).toBeNull();
    expect(fileNameOf(7)).toBeNull();
    expect(Array.from(fileNameOf('鉄'.repeat(300)) ?? '')).toHaveLength(120);
  });

  test('a file type is a plain MIME type, else bytes', () => {
    expect(fileTypeOf('Image/PNG')).toBe('image/png');
    expect(fileTypeOf('text/html; charset=utf-8')).toBe('application/octet-stream');
    expect(fileTypeOf('<script>')).toBe('application/octet-stream');
    expect(fileTypeOf(undefined)).toBe('application/octet-stream');
  });

  test('a file is read strictly, and a message carries five at most', () => {
    const file = { id: 'file0000001', name: 'plan.pdf', type: 'application/pdf', size: 1200 };
    expect(chatFileOf(file)).toEqual(file);
    expect(chatFileOf({ ...file, id: '../x' })).toBeNull();
    expect(chatFileOf({ ...file, size: CHAT_FILE_MAX + 1 })).toBeNull();
    expect(chatFileOf({ ...file, size: -1 })).toBeNull();
    expect(chatFilesOf(undefined)).toEqual([]);
    expect(chatFilesOf(Array.from({ length: 6 }, () => file))).toBeNull();
    expect(chatFilesOf([file, { ...file, name: '' }])).toBeNull();
    expect(chatReplyOf({ parts: [{ type: 'file', file }], state: 'done', error: null })).toEqual({ parts: [{ type: 'file', file }], state: 'done', error: null });
    expect(chatReplyOf({ parts: [{ type: 'file', file: { ...file, id: 'x' } }], state: 'done', error: null })).toBeNull();
  });

  test('a subagent row may carry its step count and its latest step, read strictly', () => {
    const tool = { type: 'tool', id: 'a1', name: 'Agent', input: '', result: null, ok: null };
    expect(chatPartOf({ ...tool, steps: 3, now: 'Bash ls' })).toEqual({ ...tool, steps: 3, now: 'Bash ls' });
    for (const steps of [0, -1, 1.5, '3', 200_000]) expect(chatPartOf({ ...tool, steps })).toEqual(tool);
    expect((chatPartOf({ ...tool, now: 'x'.repeat(500) }) as { now?: string }).now).toHaveLength(200);
    expect(chatPartOf({ ...tool, now: '' })).toEqual(tool);
    expect(chatPartOf({ ...tool, steps: 3, now: 'Bash ls', thought: '**Planning**\n\nNext the logs.' })).toEqual({ ...tool, steps: 3, now: 'Bash ls', thought: '**Planning**\n\nNext the logs.' });
    expect((chatPartOf({ ...tool, thought: 'y'.repeat(500) }) as { thought?: string }).thought).toHaveLength(200);
    for (const thought of ['', '  \n', 7, null, ['x']]) expect(chatPartOf({ ...tool, thought })).toEqual(tool);
    expect(chatPartOf({ ...tool, tokens: 2_350 })).toEqual({ ...tool, tokens: 2_350 });
    for (const tokens of [0, -1, 1.5, '3', 2e12]) expect(chatPartOf({ ...tool, tokens })).toEqual(tool);
    expect(chatPartOf({ ...tool, tokens: 9, under: { sub_1: 350, 'bad id': 4, sub_2: -1, sub_3: 50 } })).toEqual({ ...tool, tokens: 9, under: { sub_1: 350, sub_3: 50 } });
    for (const under of [null, 'x', [], {}, { sub: 0 }]) expect(chatPartOf({ ...tool, under })).toEqual(tool);
    const reply = { parts: [{ type: 'text', text: 'hi' }], state: 'done', error: null };
    expect(chatReplyOf({ ...reply, ms: 5, tokens: 12_000 })).toEqual({ ...reply, ms: 5, tokens: 12_000 });
    expect(chatReplyOf({ ...reply, tokens: 'many' })).toEqual(reply);
    expect(turnEventOf({ t: 'done', state: 'done', error: null, tokens: 7 })).toEqual({ t: 'done', state: 'done', error: null, tokens: 7 });
    expect(turnEventOf({ t: 'done', state: 'done', error: null, tokens: -7 })).toEqual({ t: 'done', state: 'done', error: null });
  });
});


describe('a line saying what changed in a chat', () => {
  test('reads a rename, a change of people and a change of who can open it', async () => {
    const { chatEventOf } = await import('../src/chat.ts');
    expect(chatEventOf({ kind: 'renamed', title: '  Tracker   move ' })).toEqual({ kind: 'renamed', title: 'Tracker move' });
    expect(chatEventOf({ kind: 'members', added: ['user_a'], removed: [] })).toEqual({ kind: 'members', added: ['user_a'], removed: [] });
    expect(chatEventOf({ kind: 'shared', shared: 'organization' })).toEqual({ kind: 'shared', shared: 'organization' });
    expect(chatEventOf({ kind: 'public', on: true })).toEqual({ kind: 'public', on: true });
    expect(chatEventOf({ kind: 'access', readers: ['user_a'], writers: [] })).toEqual({ kind: 'access', readers: ['user_a'], writers: [] });
    expect(chatEventOf({ kind: 'shared', shared: 'organization', access: 'read' })).toEqual({ kind: 'shared', shared: 'organization', access: 'read' });
    expect(chatEventOf({ kind: 'shared', shared: 'organization', access: 'write' })).toEqual({ kind: 'shared', shared: 'organization' });
    expect(chatEventOf({ kind: 'shared', shared: 'private', access: 'read' })).toEqual({ kind: 'shared', shared: 'private' });
    expect(chatEventOf({ kind: 'roles', readers: ['Sales'], writers: [], removed: ['Ops'] })).toEqual({ kind: 'roles', readers: ['Sales'], writers: [], removed: ['Ops'] });
  });

  test('reads nothing from a line it does not know or that is malformed', async () => {
    const { chatEventOf } = await import('../src/chat.ts');
    for (const raw of [null, {}, { kind: 'left' }, { kind: 'renamed', title: '' }, { kind: 'members', added: [], removed: [] }, { kind: 'members', added: [7], removed: [] }, { kind: 'members', added: ['a'] }, { kind: 'members', added: Array.from({ length: 51 }, () => 'a'), removed: [] }, { kind: 'shared', shared: 'public' }, { kind: 'public', on: 'yes' }, { kind: 'public' }, { kind: 'access', readers: [], writers: [] }, { kind: 'access', readers: ['a'] }, { kind: 'access', readers: [7], writers: [] }, { kind: 'roles', readers: [], writers: [], removed: [] }, { kind: 'roles', readers: ['Sales'], writers: [] }, { kind: 'roles', readers: [7], writers: [], removed: [] }]) {
      expect(chatEventOf(raw)).toBeNull();
    }
  });
});
