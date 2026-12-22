import { expect, test } from 'bun:test';
import { ApiError } from '../src/api-error.ts';
import { INITIALIZE, mcpPost, verifyRemoteMcp } from '../src/connector-mcp.ts';
import { listRemoteTools } from '../src/connector-tools.ts';
import { ConnectorVerifyError } from '../src/connector-url.ts';

const URL_MCP = new URL('https://mcp.example/path?key=secret');

for (const status of [403, 404, 424, 503]) {
  test(`mcpPost preserves the exact ApiError with status ${status} from a guarded transport`, async () => {
    const refusal = new ApiError('The organization connector is unavailable.', status);
    await expect(mcpPost(URL_MCP, { kind: 'none' }, INITIALIZE, {
      timeoutMs: 1000,
      fetch: async () => { throw refusal; },
    })).rejects.toBe(refusal);
  });
}

test('verification also preserves the typed transport status', async () => {
  const refusal = new ApiError('The organization connector is unavailable.', 503);
  await expect(verifyRemoteMcp(URL_MCP, { kind: 'none' }, async () => { throw refusal; })).rejects.toBe(refusal);
});

test('untyped connection failures remain ConnectorVerifyError refusals', async () => {
  const request = mcpPost(URL_MCP, { kind: 'none' }, INITIALIZE, {
    timeoutMs: 1000,
    fetch: async () => { throw new Error('network unavailable'); },
  });
  await expect(request).rejects.toBeInstanceOf(ConnectorVerifyError);
  await expect(request).rejects.toMatchObject({ status: 400 });
  await expect(request).rejects.toThrow('Metro could not reach mcp.example');
});

test('an event stream that opens with an empty event still verifies and lists its tools', async () => {
  const streamed = (body: string): Response => {
    const { id, method } = JSON.parse(body) as { id?: number; method: string };
    if (id === undefined) return new Response(null, { status: 202 });
    const result = method === 'initialize'
      ? { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'example', title: 'Example' } }
      : { tools: [{ name: 'search', inputSchema: { type: 'object' } }] };
    const text = `id: 1\ndata: \n\nevent: message\nid: 2\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`;
    return new Response(text, { headers: { 'content-type': 'text/event-stream' } });
  };
  const send = async (_url: string, init?: RequestInit): Promise<Response> => streamed(String(init?.body));
  expect((await verifyRemoteMcp(URL_MCP, { kind: 'none' }, send)).server).toBe('Example');
  expect((await listRemoteTools(URL_MCP, { kind: 'none' }, send)).map((tool) => tool.name)).toEqual(['search']);
});
