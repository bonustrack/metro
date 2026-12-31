import { describe, expect, test } from 'bun:test';
import { APPROVAL_PENDING_MAX, APPROVAL_USE_MS } from '@metro-labs/http/approval-rules';
import { ASKS_KEPT_MAX, AskLedger, type AskedCall } from '../src/approvals/ledger.ts';

const T0 = Date.parse('2026-11-10T10:00:00.000Z');
const CALL: AskedCall = { digest: 'digest-a', chat: 'chat0000001', agent: 'agent000001', asker: 'user_1' };
const VIDEO = { source: 'source-a', request: 'request-a', model: 'model-a', audio: null };

const opened = (ledger: AskLedger, id: string, call: AskedCall = CALL) => {
  const ask = ledger.ask(id, call, VIDEO);
  if (ask === undefined) throw new Error(`could not open ${id}`);
  return ask;
};

describe('the approvals the daemon holds for videos', () => {
  test('an approved call runs once, and only for exactly that call', () => {
    const ledger = new AskLedger();
    opened(ledger, 'abcde');
    expect(ledger.judge('abcde', CALL, T0).kind).toBe('waiting');
    ledger.settle('abcde', 'allow', T0 + 1000);
    const others: AskedCall[] = [
      { ...CALL, digest: 'digest-b' },
      { ...CALL, chat: 'chat0000002' },
      { ...CALL, asker: 'user_2' },
      { ...CALL, agent: 'agent000002' },
    ];
    for (const other of others) expect(ledger.judge('abcde', other, T0 + 2000)).toEqual({ kind: 'spent', why: 'other' });
    const verdict = ledger.judge('abcde', CALL, T0 + 2000);
    if (verdict.kind !== 'ready') throw new Error(`expected a usable approval, got ${verdict.kind}`);
    expect(ledger.use(verdict.ask, T0 + 2000)).toBe(true);
    expect(ledger.use(verdict.ask, T0 + 2000)).toBe(false);
    expect(ledger.judge('abcde', CALL, T0 + 3000)).toEqual({ kind: 'spent', why: 'used' });
    expect(ledger.judge('zzzzz', CALL, T0)).toEqual({ kind: 'spent', why: 'unknown' });
  });

  test('an approval counts for 10 minutes after the answer, not after the request', () => {
    const ledger = new AskLedger();
    opened(ledger, 'abcde');
    const answeredAt = T0 + 5 * 3_600_000;
    ledger.settle('abcde', 'allow', answeredAt);
    expect(ledger.judge('abcde', CALL, answeredAt + APPROVAL_USE_MS).kind).toBe('ready');
    expect(ledger.judge('abcde', CALL, answeredAt + APPROVAL_USE_MS + 1)).toEqual({ kind: 'spent', why: 'late' });
    expect(ledger.standing(CALL, answeredAt + APPROVAL_USE_MS + 1)).toBeUndefined();
  });

  test('an answer is taken once: a second answer changes nothing', () => {
    const ledger = new AskLedger();
    opened(ledger, 'abcde');
    ledger.settle('abcde', 'deny', T0 + 1);
    ledger.settle('abcde', 'allow', T0 + 2);
    expect(ledger.judge('abcde', CALL, T0 + 3).kind).toBe('denied');
    ledger.settle('zzzzz', 'allow', T0);
    expect(ledger.has('zzzzz')).toBe(false);
  });

  test('the same call finds its waiting request, or the approval it has not used yet', () => {
    const ledger = new AskLedger();
    const ask = opened(ledger, 'abcde');
    expect(ledger.standing(CALL, T0)).toBe(ask);
    expect(ledger.standing({ ...CALL, digest: 'digest-b' }, T0)).toBeUndefined();
    ledger.settle('abcde', 'allow', T0 + 1);
    expect(ledger.standing(CALL, T0 + 2)).toBe(ask);
    ledger.use(ask, T0 + 2);
    expect(ledger.standing(CALL, T0 + 3)).toBeUndefined();
    opened(ledger, 'bcdef');
    ledger.settle('bcdef', 'deny', T0 + 4);
    expect(ledger.standing(CALL, T0 + 5)).toBeUndefined();
  });

  test('expired and denied requests never run', () => {
    const ledger = new AskLedger();
    for (const [id, answer] of [['abcde', 'expired'], ['cdefg', 'deny']] as const) {
      opened(ledger, id, { ...CALL, digest: id });
      ledger.settle(id, answer, T0 + 1);
    }
    expect(ledger.judge('abcde', { ...CALL, digest: 'abcde' }, T0 + 2)).toEqual({ kind: 'spent', why: 'expired' });
    expect(ledger.judge('cdefg', { ...CALL, digest: 'cdefg' }, T0 + 2).kind).toBe('denied');
  });

  test('at most 50 requests wait at once, and an answer makes room', () => {
    const ledger = new AskLedger();
    for (let i = 0; i < APPROVAL_PENDING_MAX; i += 1) opened(ledger, `id${String(i)}`, { ...CALL, digest: `d${String(i)}` });
    expect(ledger.ask('extra', { ...CALL, digest: 'extra' }, VIDEO)).toBeUndefined();
    ledger.settle('id0', 'deny', T0 + 1);
    expect(ledger.ask('extra', { ...CALL, digest: 'extra' }, VIDEO)?.id).toBe('extra');
    expect(ledger.ask('extra', { ...CALL, digest: 'again' }, VIDEO)).toBeUndefined();
  });

  test('never more than 500 requests are kept: the oldest answered ones go first, a waiting one never', () => {
    const ledger = new AskLedger();
    opened(ledger, 'abcde');
    for (let i = 0; i < ASKS_KEPT_MAX + 20; i += 1) {
      opened(ledger, `id${String(i)}`, { ...CALL, digest: `d${String(i)}` });
      ledger.settle(`id${String(i)}`, 'deny', T0 + i);
    }
    expect(ledger.has('id0')).toBe(false);
    expect(ledger.has('id21')).toBe(true);
    expect(ledger.has(`id${String(ASKS_KEPT_MAX + 19)}`)).toBe(true);
    expect(ledger.judge('abcde', CALL, T0).kind).toBe('waiting');
  });
});
