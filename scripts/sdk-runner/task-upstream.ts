import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { isRecord } from '../../packages/core/src/is-record.js';

interface ToolBlock { type: 'tool_use'; name: string; input: Record<string, unknown> }
const INPUT_TOKENS = 50;
export type Block = { type: 'text'; text: string } | ToolBlock;
export interface ModelRequest { at: number; worker: boolean; text: string; body: Record<string, unknown> }

export function texts(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(texts).join('\n');
  if (!isRecord(value)) return '';
  return [value.text, value.content].map(texts).filter(Boolean).join('\n');
}

function stream(res: ServerResponse, model: string, blocks: Block[], inputTokens: number): void {
  if (res.destroyed) return;
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const write = (event: string, data: Record<string, unknown>): void => {
    res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  };
  write('message_start', { message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: inputTokens, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
  blocks.forEach((block, index) => {
    if (block.type === 'text') {
      write('content_block_start', { index, content_block: { type: 'text', text: '' } });
      write('content_block_delta', { index, delta: { type: 'text_delta', text: block.text } });
    } else {
      write('content_block_start', { index, content_block: { type: 'tool_use', id: `toolu_${randomUUID()}`, name: block.name, input: {} } });
      write('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
    }
    write('content_block_stop', { index });
  });
  write('message_delta', { delta: { stop_reason: blocks.some((block) => block.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 7 } });
  write('message_stop', {});
  res.end();
}

export async function listen(server: Server): Promise<string> {
  const port = 10_000 + Math.floor(Math.random() * 19_000);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  return `http://127.0.0.1:${port}`;
}

export class TaskUpstream {
  readonly seen: ModelRequest[] = [];
  readonly failures: string[] = [];
  script: (request: ModelRequest) => Promise<Block[]> = () => Promise.resolve([]);
  base = '';
  private readonly server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => { chunks.push(chunk); });
    req.on('end', () => {
      try { this.handle((req.url ?? '').split('?')[0], Buffer.concat(chunks).toString(), res); }
      catch (err) {
        this.failures.push(String(err));
        res.writeHead(500).end(String(err));
      }
    });
  });

  async start(): Promise<void> { this.base = await listen(this.server); }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  private handle(path: string | undefined, raw: string, res: ServerResponse): void {
    if (path?.endsWith('/count_tokens')) { res.writeHead(200).end(JSON.stringify({ input_tokens: INPUT_TOKENS })); return; }
    if (path?.endsWith('/models')) { res.writeHead(200).end(JSON.stringify({ data: [], has_more: false })); return; }
    if (path?.endsWith('/api/hello')) { res.writeHead(200).end(); return; }
    assert.ok(path?.endsWith('/messages'), `Unexpected SDK upstream path: ${String(path)}`);
    const body: unknown = JSON.parse(raw);
    assert.ok(isRecord(body));
    assert.ok(Array.isArray(body.messages));
    const messages: unknown[] = body.messages;
    const lastAssistant = messages.findLastIndex((message) => isRecord(message) && message.role === 'assistant');
    const fresh = messages.slice(lastAssistant + 1);
    const text = texts(fresh);
    const worker = texts(messages[0]).includes('FIXTURE_WORKER');
    const model = typeof body.model === 'string' ? body.model : 'fixture-model';
    const request = { at: Date.now(), text, worker, body };
    this.seen.push(request);
    this.script(request).then((blocks) => {
      if (body.stream === true) stream(res, model, blocks, INPUT_TOKENS);
      else if (!res.destroyed) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model,
        content: blocks.map((block) => block.type === 'tool_use' ? { ...block, id: `toolu_${randomUUID()}` } : block),
        stop_reason: blocks.some((block) => block.type === 'tool_use') ? 'tool_use' : 'end_turn',
        stop_sequence: null, usage: { input_tokens: INPUT_TOKENS, output_tokens: 7 },
      }));
    }).catch((err: unknown) => {
      this.failures.push(String(err));
      if (!res.destroyed) res.writeHead(500).end(String(err));
    });
  }
}
