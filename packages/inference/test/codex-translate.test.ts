import { describe, expect, test } from 'bun:test';
import { codexToolName, decodeSignature, effortOf, encodeSignature, inputItems, systemText, ToolNames, toolChoiceOf, toolItems, toResponsesRequest } from '@metro-labs/inference/codex-translate';

const opts = { promptCacheKey: 'sess' };

describe('what Claude Code sends becomes a Responses request', () => {
  test('the system prompt rides as instructions, and nothing is put in front of the conversation', () => {
    const body = { model: 'x', system: [{ type: 'text', text: 'be brief', cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: 'hi' }] };
    const direct = toResponsesRequest(body, 'gpt-5.4', opts);
    expect(direct.instructions).toBe('be brief');
    expect(direct.input).toEqual([{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }]);
    expect('instructions' in toResponsesRequest({ model: 'x', messages: [] }, 'gpt-5.4', opts)).toBe(false);
    expect(systemText('plain string')).toBe('plain string');
    expect(direct).toMatchObject({ model: 'gpt-5.4', store: false, stream: true, include: ['reasoning.encrypted_content'], prompt_cache_key: 'sess', parallel_tool_calls: true, tool_choice: 'auto' });
  });

  test('tool results, tool calls, images and replayed reasoning map onto Responses items in order', () => {
    const reasoning = { id: 'rs_1', encrypted_content: 'ENC' };
    const messages = [
      { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'hmm', signature: encodeSignature(reasoning) },
          { type: 'text', text: 'checking' },
          { type: 'tool_use', id: 'call_1', name: 'Bash', input: { command: 'ls' } },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: [{ type: 'text', text: 'a.txt' }] }, { type: 'text', text: 'and?' }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'foreign', signature: 'not-ours' }] },
    ];
    const items = inputItems(messages);
    expect(items).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'look' }, { type: 'input_image', image_url: 'data:image/png;base64,AAA' }] },
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'ENC', summary: [] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'checking' }] },
      { type: 'function_call', call_id: 'call_1', name: 'Bash', arguments: '{"command":"ls"}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'a.txt' },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'and?' }] },
    ]);
    expect(decodeSignature('not-ours')).toBeNull();
    expect(decodeSignature(encodeSignature(reasoning))).toEqual(reasoning);
  });

  test('only function tools cross over, tool_choice maps, and effort follows Claude Code', () => {
    expect(toolItems([{ name: 'Bash', description: 'run', input_schema: { type: 'object' } }, { type: 'web_search_20250305', name: 'web_search' }])).toEqual([
      { type: 'function', name: 'Bash', description: 'run', parameters: { type: 'object' }, strict: false },
    ]);
    expect(toolChoiceOf({ type: 'any' })).toBe('required');
    expect(toolChoiceOf({ type: 'tool', name: 'Bash' })).toEqual({ type: 'function', name: 'Bash' });
    expect(toolChoiceOf(undefined)).toBe('auto');
    expect(effortOf({})).toBe('medium');
    expect(effortOf({ output_config: { effort: 'high' } })).toBe('high');
    expect(effortOf({ thinking: { type: 'enabled', budget_tokens: 2_000 } })).toBe('low');
    expect(effortOf({ thinking: { type: 'enabled', budget_tokens: 32_000 } })).toBe('high');
    expect(effortOf({ thinking: { type: 'disabled' } })).toBe('low');
  });
});

describe("the route's level for a request that asks no effort", () => {
  test('it replaces medium, max becomes xhigh, and anything the request asked still wins', () => {
    expect(effortOf({}, 'low')).toBe('low');
    expect(effortOf({}, 'max')).toBe('xhigh');
    expect(effortOf({}, null)).toBe('medium');
    expect(effortOf({ output_config: { effort: 'high' } }, 'low')).toBe('high');
    expect(effortOf({ thinking: { type: 'enabled', budget_tokens: 8_000 } }, 'low')).toBe('medium');
    expect(effortOf({ thinking: { type: 'enabled', budget_tokens: 32_000 } }, 'low')).toBe('high');
    expect(effortOf({ thinking: { type: 'disabled' } }, 'max')).toBe('low');
    expect(toResponsesRequest({ model: 'x', messages: [] }, 'gpt-5.4', { promptCacheKey: 'k', unaskedEffort: 'max' }).reasoning).toEqual({ effort: 'xhigh', summary: 'auto' });
    expect(toResponsesRequest({ model: 'x', messages: [] }, 'gpt-5.4', { promptCacheKey: 'k' }).reasoning).toEqual({ effort: 'medium', summary: 'auto' });
  });
});

describe('tool names Codex would refuse', () => {
  const long = 'mcp__claude_ai_Better_Stack__available_incident_escalation_policies';

  test('a short plain name passes through, a long or odd one becomes a 64-char alias that restores', () => {
    expect(codexToolName('Bash')).toBe('Bash');
    expect(codexToolName('mcp__metro__send')).toBe('mcp__metro__send');
    const alias = codexToolName(long);
    expect(alias).toHaveLength(64);
    expect(alias).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(alias).toBe(codexToolName(long));
    expect(alias).not.toBe(codexToolName(`${long}_x`));
    expect(codexToolName('web.search')).toMatch(/^web_search_[0-9a-f]{8}$/);
    const names = new ToolNames();
    expect(names.alias(long)).toBe(alias);
    expect(names.restore(alias)).toBe(long);
    expect(names.restore('Bash')).toBe('Bash');
  });

  test('the request carries the alias everywhere the name appears', () => {
    const names = new ToolNames();
    const request = toResponsesRequest(
      {
        messages: [
          { role: 'assistant', content: [{ type: 'tool_use', id: 'call_1', name: long, input: { q: 1 } }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'ok' }] },
        ],
        tools: [{ name: long, description: 'd', input_schema: { type: 'object' } }],
        tool_choice: { type: 'tool', name: long },
      },
      'gpt-5.4',
      { promptCacheKey: 'k', names },
    );
    const alias = codexToolName(long);
    expect(request.tools[0]?.name).toBe(alias);
    expect(request.input[0]).toMatchObject({ type: 'function_call', name: alias });
    expect(request.tool_choice).toEqual({ type: 'function', name: alias });
    expect(names.restore(alias)).toBe(long);
  });
});

describe('what the translator smooths over', () => {
  test('max effort becomes xhigh, an image in a tool result reaches the model, and a failed tool says so', () => {
    expect(effortOf({ output_config: { effort: 'max' } })).toBe('xhigh');
    expect(effortOf({ output_config: { effort: 'xhigh' } })).toBe('xhigh');
    expect(effortOf({ output_config: { effort: 'silly' } })).toBe('medium');
    expect(effortOf({ output_config: { effort: 'silly' } }, 'low')).toBe('low');
    const items = inputItems(
      [
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'call_1',
              content: [{ type: 'text', text: 'saw' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: '' }, { type: 'text', text: 'then' }],
            },
            { type: 'tool_result', tool_use_id: 'call_2', is_error: true, content: 'no such file' },
            { type: 'tool_result', tool_use_id: 'call_3', is_error: true, content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' } }, { type: 'image', source: { type: 'url', url: 'https://x.test/b.png' } }] },
            { type: 'tool_result', tool_use_id: 'call_4', content: [{ type: 'image', source: { type: 'url', url: 'https://x.test/a.png' } }] },
          ],
        },
      ],
    );
    const png = { type: 'input_image', image_url: 'data:image/png;base64,AAAA' };
    const note = '[an image was attached here; this model cannot see it]';
    expect(items[0]).toEqual({ type: 'function_call_output', call_id: 'call_1', output: [{ type: 'input_text', text: 'saw' }, png, { type: 'input_text', text: 'then' }] });
    expect(items[1]).toEqual({ type: 'function_call_output', call_id: 'call_2', output: '[tool error] no such file' });
    expect(items[2]).toEqual({
      type: 'function_call_output',
      call_id: 'call_3',
      output: [{ type: 'input_text', text: '[tool error]' }, { type: 'input_image', image_url: 'data:image/jpeg;base64,BBBB' }, { type: 'input_text', text: note }],
    });
    expect(items[3]).toEqual({ type: 'function_call_output', call_id: 'call_4', output: note });
  });
});

describe('explicit prompt cache breakpoints, for the official Continue with ChatGPT route', () => {
  const BP = { mode: 'explicit' };
  const turns = [
    { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'text', text: 'please', cache_control: { type: 'ephemeral' } }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'a.txt' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'c2', name: 'Read', input: {} }, { type: 'tool_use', id: 'c3', name: 'Read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c2', content: 'one' }, { type: 'tool_result', tool_use_id: 'c3', content: 'two' }, { type: 'text', text: '<system-reminder>' }] },
  ];

  test('mark the end of every user turn, where each earlier request ended and wrote its cache, and nothing else', () => {
    expect(inputItems(turns, new ToolNames(), true)).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'look' }, { type: 'input_text', text: 'please', prompt_cache_breakpoint: BP }] },
      { type: 'function_call', call_id: 'c1', name: 'Bash', arguments: '{"command":"ls"}' },
      { type: 'function_call_output', call_id: 'c1', output: [{ type: 'input_text', text: 'a.txt', prompt_cache_breakpoint: BP }] },
      { type: 'function_call', call_id: 'c2', name: 'Read', arguments: '{}' },
      { type: 'function_call', call_id: 'c3', name: 'Read', arguments: '{}' },
      { type: 'function_call_output', call_id: 'c2', output: 'one' },
      { type: 'function_call_output', call_id: 'c3', output: 'two' },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<system-reminder>', prompt_cache_breakpoint: BP }] },
    ]);
    expect(JSON.stringify(inputItems(turns))).not.toContain('prompt_cache_breakpoint');
    expect(JSON.stringify(toResponsesRequest({ model: 'x', messages: turns }, 'gpt-6.3-astra', opts))).not.toContain('prompt_cache_breakpoint');
  });

  test('each request stays an exact prefix of the next one, so the breakpoint an earlier request wrote is found again', () => {
    for (let n = 1; n < turns.length; n += 1) {
      const before = toResponsesRequest({ model: 'x', messages: turns.slice(0, n) }, 'gpt-6.3-astra', { ...opts, breakpoints: true }).input;
      const after = toResponsesRequest({ model: 'x', messages: turns.slice(0, n + 1) }, 'gpt-6.3-astra', { ...opts, breakpoints: true }).input;
      expect(after.slice(0, before.length)).toEqual(before);
    }
  });

  test('a turn that ends in an image, an empty result or nothing keeps its shape, since a breakpoint goes only on text', () => {
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } };
    const odd = [
      { role: 'user', content: [{ type: 'text', text: 'see' }, image] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'Bash', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '' }] },
      { role: 'user', content: [] },
    ];
    expect(inputItems(odd, new ToolNames(), true)).toEqual(inputItems(odd));
  });
});
