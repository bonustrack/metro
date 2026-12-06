import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentKey } from '../src/connectors/agent-key.ts';
import type { MetroApi } from '../src/connectors/metro-api.ts';
import { AgentMemory, type AgentMemoryDeps } from '../src/agent-memory/agent-memory.ts';
import { enrolledKey, OWNER } from './org-models-fixture.ts';

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export class FakeMemoryApi {
  readonly asked: { path: string; body: Record<string, unknown> }[] = [];
  imported: { imported: number; refused: { path: string; size: number; reason: string }[] } | null = null;
  fail: { status: number; body: unknown } | 'drop' | null = null;
  readonly api: MetroApi = { base: 'https://api.metro.box', fetch: (url, init) => this.fetch(url, init), now: () => Date.now() };

  get keeps(): boolean {
    return this.imported !== null;
  }

  imports(): Record<string, unknown>[] {
    return this.asked.filter((ask) => ask.path === '/api/agents/memory/import').map((ask) => ask.body);
  }

  private fetch(url: string, init: RequestInit): Promise<Response> {
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
    this.asked.push({ path: new URL(url).pathname, body });
    if (this.fail === 'drop') return Promise.reject(new Error('dropped'));
    if (this.fail !== null) return Promise.resolve(json(this.fail.status, this.fail.body));
    this.imported ??= { imported: Array.isArray(body.notes) ? body.notes.length : 0, refused: [] };
    return Promise.resolve(json(200, this.imported));
  }
}

export interface MemoryBox {
  dir: string;
  agents: string;
  claude: string;
  home: string;
  copyHome: string;
  project: string;
}

export function memoryBox(): MemoryBox {
  const dir = mkdtempSync(join(tmpdir(), 'metro-agent-memory-'));
  const home = join(dir, 'home');
  mkdirSync(join(dir, 'agents'), { recursive: true });
  mkdirSync(join(home, '.claude'), { recursive: true });
  return { dir, agents: join(dir, 'agents'), claude: join(home, '.claude'), home, copyHome: join(dir, 'metro', 'memory'), project: realpathSync(home).replace(/[^A-Za-z0-9]/g, '-') };
}

export const KEY: AgentKey = enrolledKey();

export interface MemoryOptions {
  key?: () => AgentKey | null;
  onMoved?: () => void;
  now?: () => number;
  copyUnused?: () => Promise<boolean>;
}

export function memoryDeps(box: MemoryBox, api: FakeMemoryApi, options: MemoryOptions = {}): AgentMemoryDeps {
  return {
    owner: () => OWNER,
    key: options.key ?? (() => KEY),
    api: api.api,
    agents: box.agents,
    claude: box.claude,
    home: box.home,
    copyHome: box.copyHome,
    copyUnused: options.copyUnused ?? (() => Promise.resolve(false)),
    ...(options.onMoved === undefined ? {} : { onMoved: options.onMoved }),
    ...(options.now === undefined ? {} : { now: options.now }),
  };
}

export const memoryFor = (box: MemoryBox, api: FakeMemoryApi, options: MemoryOptions = {}): AgentMemory => new AgentMemory(memoryDeps(box, api, options));
