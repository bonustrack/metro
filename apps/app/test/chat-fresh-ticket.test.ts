import { describe, expect, test } from 'bun:test';
import { ForbiddenError, HttpError } from '@metro-labs/client/api/client';
import { withFreshTicket } from '../src/lib/chat-handover.ts';

const STALE = 'This chat needs a fresh ticket from metro.box. Reload the chat.';

describe('a chat action the box refuses for its ticket', () => {
  test('a refusal gets one fresh ticket and runs again with it', async () => {
    const seen: string[] = [];
    let renewed = 0;
    const out = await withFreshTicket('old', async () => {
      renewed += 1;
      return 'new';
    }, async (ticket) => {
      seen.push(ticket);
      if (ticket === 'old') throw new ForbiddenError(STALE);
      return 'answered';
    });
    expect(out).toEqual({ ticket: 'new', value: 'answered' });
    expect(seen).toEqual(['old', 'new']);
    expect(renewed).toBe(1);
  });

  test('a second refusal is the answer: no loop', async () => {
    let runs = 0;
    const out = withFreshTicket('old', async () => 'new', async () => {
      runs += 1;
      throw new ForbiddenError('This chat ticket was made for someone else.');
    });
    await expect(out).rejects.toThrow('made for someone else');
    expect(runs).toBe(2);
  });

  test('any other failure is not retried', async () => {
    let renewed = 0;
    const out = withFreshTicket('old', async () => {
      renewed += 1;
      return 'new';
    }, async () => {
      throw new HttpError('The box did not answer.', 500);
    });
    await expect(out).rejects.toThrow('The box did not answer.');
    expect(renewed).toBe(0);
  });
});
