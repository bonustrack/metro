import { describe, expect, test } from 'bun:test';
import { WorkersReport } from '../src/chat/workers-report.ts';

const tick = (ms = 10): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('telling metro.box whether workers run in a chat', () => {
  test('sends only a change, for each chat on its own', async () => {
    const heard: string[] = [];
    const report = new WorkersReport((chat, running) => {
      heard.push(`${chat} ${String(running)}`);
      return Promise.resolve();
    }, 60_000);
    report.note('chat0000001', false);
    report.note('chat0000001', true);
    report.note('chat0000001', true);
    report.note('chat0000002', true);
    report.note('chat0000001', false);
    report.note('chat0000002', false);
    await tick();
    expect(heard).toEqual(['chat0000001 true', 'chat0000002 true', 'chat0000001 false', 'chat0000002 false']);
  });

  test('says it again while workers run, and stops saying it once they stopped', async () => {
    const heard: boolean[] = [];
    const report = new WorkersReport((_chat, running) => {
      heard.push(running);
      return Promise.resolve();
    }, 15);
    report.note('chat0000001', true);
    await tick(50);
    report.note('chat0000001', false);
    await tick(1);
    const said = heard.length;
    await tick(50);
    expect(said).toBeGreaterThanOrEqual(3);
    expect(heard.slice(0, said - 1).every((running) => running)).toBe(true);
    expect(heard.at(-1)).toBe(false);
    expect(heard).toHaveLength(said);
  });

  test('sends the calls of one chat in order, even when one is slow, and a failure does not stop the next', async () => {
    const heard: string[] = [];
    let calls = 0;
    const report = new WorkersReport(async (_chat, running) => {
      calls += 1;
      if (calls === 1) {
        await tick(30);
        throw new Error('metro.box is down');
      }
      heard.push(String(running));
    }, 60_000);
    report.note('chat0000001', true);
    report.note('chat0000001', false);
    report.note('chat0000001', true);
    await tick(80);
    expect(calls).toBe(3);
    expect(heard).toEqual(['false', 'true']);
  });
});
