import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAgentActivity } from '../src/claude/runner-activity.ts';

const homes: string[] = [];
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }); });

test('activity reads are bounded, optional and do not return arbitrary snapshot fields', async () => {
  const home = mkdtempSync(join(tmpdir(), 'metro-runner-status-'));
  homes.push(home);
  mkdirSync(join(home, '.metro'));
  const path = join(home, '.metro', 'agent-status.json');
  expect(await readAgentActivity(home)).toBeNull();
  writeFileSync(path, '{bad');
  expect(await readAgentActivity(home)).toBeNull();
  writeFileSync(path, JSON.stringify({ runner: 'sdk', pid: 123, updatedAt: 1000, phase: 'starting', key: 'not-for-api' }));
  expect(await readAgentActivity(home)).toMatchObject({ runner: 'sdk', phase: 'starting', pid: 123 });
  expect(await readAgentActivity(home)).not.toHaveProperty('key');
  writeFileSync(path, JSON.stringify({ runner: 'sdk', pid: 123, updatedAt: 1000, phase: 'idle', tasks: [{ id: 'w', status: 'running', description: 'Inspect worker\nPRIVATE prompt', lastObservedModel: 'worker-model', summary: 'PRIVATE result' }] }));
  expect((await readAgentActivity(home))?.tasks[0]).toMatchObject({ description: 'Inspect worker', lastObservedModel: 'worker-model' });
  expect(JSON.stringify(await readAgentActivity(home))).not.toContain('PRIVATE');
  const valid = JSON.stringify({ runner: 'sdk', pid: 123, updatedAt: 1000, phase: 'idle' });
  writeFileSync(path, valid.padEnd(65_536));
  expect(await readAgentActivity(home)).not.toBeNull();
  writeFileSync(path, valid.padEnd(65_537));
  expect(await readAgentActivity(home)).toBeNull();
  writeFileSync(path, JSON.stringify({ runner: 'sdk', pid: 123, updatedAt: 1000, phase: 'idle', padding: 'x'.repeat(70000) }));
  expect(await readAgentActivity(home)).toBeNull();
});
