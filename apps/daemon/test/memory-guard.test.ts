import { describe, expect, test } from 'bun:test';
import { guardOnce, largestGroup, memoryOf, reserveOf } from '../src/claude/memory-guard.ts';

const GIB = 1024 * 1024;
const PS = [
  '  221   176 metro      1354032 bun run /var/lib/metro/.metro/runtime/trains/xmtp.ts',
  '13916   176 agent       138552 node /var/lib/metro/.npm-global/lib/node_modules/@stage-labs/metro/dist/cli.js chat',
  '14017 13940 agent      5075520 /home/agent/.metro/sdk-runner/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude --output-format',
  '  154   154 agent       900000 /home/agent/work/pg17/bin/postgres -D /home/agent/work/pgdata',
  '20001 20000 agent       100000 /bin/bash -c render.sh',
  '20002 20000 agent      2000000 /home/agent/.local/bin/blender -b head.blend',
  '20003 20000 agent      1500000 /home/agent/.local/bin/blender -b head.blend',
  '30001 30000 agent      3000000 node build.js',
].join('\n');

function rig(free: number, ps = PS) {
  const killed: number[] = [];
  return { killed, deps: { read: () => ({ total: 12 * GIB, free }), list: () => Promise.resolve(ps), kill: (group: number) => { killed.push(group); return Promise.resolve(); }, user: 'agent' } };
}

describe('the memory guard', () => {
  test('ends the largest command of the agent, counted with everything it started', async () => {
    const made = rig(GIB);
    expect(await guardOnce(made.deps)).toBe('ended');
    expect(made.killed).toEqual([20000]);
  });

  test("never ends Metro, an agent session or a database, whatever they hold", () => {
    const own = PS.split('\n').slice(0, 4).join('\n');
    expect(largestGroup(own, 'agent')).toBeNull();
  });

  test('does nothing while memory is left, and looks closer when it runs low', async () => {
    const calm = rig(8 * GIB);
    const near = rig(3 * GIB);
    expect([await guardOnce(calm.deps), await guardOnce(near.deps)]).toEqual(['fine', 'near']);
    expect([...calm.killed, ...near.killed]).toEqual([]);
  });

  test('keeps 15% free, from 768 MB to 2 GB, and reads the memory file', () => {
    expect([3, 4, 12, 24].map((gib) => reserveOf(gib * GIB) / 1024)).toEqual([768, 768, 1843.1999023437498, 2048].map((mib) => expect.closeTo(mib, 0)));
    expect(memoryOf('MemTotal:       12582912 kB\nMemFree: 1 kB\nMemAvailable:   10381900 kB\n')).toEqual({ total: 12582912, free: 10381900 });
    expect(memoryOf('nothing')).toBeNull();
  });
});
