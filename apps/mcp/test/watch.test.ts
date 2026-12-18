import { describe, expect, test } from 'bun:test';
import { Watch, WATCH_BATCH, type Watched } from '../src/watch.ts';

const TICK_MS = 20;

const box = (n: number, owner = 'org_01OWNER'): Watched => ({ agent: `agent${String(n).padStart(6, '0')}`, owner });

function watched(found: (boxes: readonly Watched[]) => readonly Watched[] = () => []): { watch: Watch; checks: Watched[][] } {
  const checks: Watched[][] = [];
  const watch = new Watch('test', (boxes) => {
    checks.push([...boxes]);
    return Promise.resolve(found(boxes));
  }, TICK_MS, Date.now);
  return { watch, checks };
}

const held = (ms: number): AbortSignal => AbortSignal.timeout(ms);

describe('the shared watch', () => {
  test('one check a tick covers every waiting box, and wakes only the boxes it found', async () => {
    const { watch, checks } = watched((boxes) => boxes.filter((one) => one.agent === box(2).agent));
    const waits = [1, 2, 3].map((n) => watch.wait(box(n), held(150)));
    expect(await waits[1]).toBe(true);
    expect(checks[0]?.map((one) => one.agent).sort()).toEqual([box(1).agent, box(2).agent, box(3).agent]);
    expect(await Promise.all([waits[0], waits[2]])).toEqual([false, false]);
  });

  test('a box this copy wrote for is woken at once, with no check', async () => {
    const { watch, checks } = watched();
    const waiting = watch.wait(box(1), held(1000));
    watch.notify(box(1).agent);
    expect(await waiting).toBe(true);
    expect(checks).toEqual([]);
  });

  test('a box that leaves is dropped, and nothing is read once nobody waits', async () => {
    const { watch, checks } = watched();
    const gone = new AbortController();
    const leaving = watch.wait(box(1), gone.signal);
    const staying = watch.wait(box(2), held(70));
    gone.abort();
    expect(await leaving).toBe(false);
    expect(watch.waiting()).toBe(1);
    expect(await staying).toBe(false);
    expect(watch.waiting()).toBe(0);
    const reads = checks.length;
    expect(checks.every((boxes) => boxes.every((one) => one.agent === box(2).agent))).toBe(true);
    await Bun.sleep(TICK_MS * 4);
    expect(checks.length).toBeLessThanOrEqual(reads + 1);
  });

  test('many waiting boxes are read in batches, so each query stays bounded', async () => {
    const { watch, checks } = watched();
    const count = WATCH_BATCH * 2 + 1;
    const waits = Array.from({ length: count }, (_, n) => watch.wait(box(n), held(TICK_MS * 3)));
    await Promise.all(waits);
    expect(checks.slice(0, 3).map((boxes) => boxes.length)).toEqual([WATCH_BATCH, WATCH_BATCH, 1]);
  });

  test('a box found under another organization is not woken', async () => {
    const { watch } = watched(() => [box(1, 'org_01ELSEWHERE')]);
    expect(await watch.wait(box(1), held(80))).toBe(false);
  });

  test('a box that only waits to be woken is never read, but is still woken by this copy', async () => {
    const { watch, checks } = watched(() => [box(1)]);
    const quiet = watch.wait(box(1), held(1000), false);
    await Bun.sleep(TICK_MS * 3);
    expect(checks).toEqual([]);
    watch.notify(box(1).agent);
    expect(await quiet).toBe(true);
  });

  test('a failing read wakes nobody and the watch goes on', async () => {
    let fail = true;
    const watch = new Watch('test', () => (fail ? Promise.reject(new Error('down')) : Promise.resolve([box(1)])), TICK_MS, Date.now);
    const waiting = watch.wait(box(1), held(1000));
    await Bun.sleep(TICK_MS * 3);
    fail = false;
    expect(await waiting).toBe(true);
  });
});
