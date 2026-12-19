import { describe, expect, test } from 'bun:test';
import { jobEndOf, jobLine } from '../src/chat-job.ts';
import { turnStreamOf } from '../src/chat.ts';

describe('the end of a background job, as the chat process reads it', () => {
  test('a well formed end reads as it was sent, and its line carries it whole', () => {
    const end = { id: 'job-12', status: 0, signal: null, ms: 1500 };
    expect(jobEndOf(jobLine(end))).toEqual(end);
    expect(jobLine(end)).toEqual({ t: 'job', ...end });
    expect(jobEndOf({ id: 'job-1', status: null, signal: 'SIGTERM', failed: ' no agent ', ms: 3 })).toEqual({ id: 'job-1', status: null, signal: 'SIGTERM', failed: ' no agent ', ms: 3 });
  });

  test('anything else is refused or cleaned, never passed on as it came', () => {
    for (const id of ['job-', 'job-x', '../job-1', 'job-1234567890', 7, undefined]) expect(jobEndOf({ id, status: 0, signal: null, ms: 1 })).toBeNull();
    expect(jobEndOf(null)).toBeNull();
    expect(jobEndOf({ id: 'job-1', status: 256, signal: 'kill', failed: '', ms: -1 })).toEqual({ id: 'job-1', status: null, signal: null, ms: 0 });
    expect(jobEndOf({ id: 'job-1', status: 1.5, signal: 'SIGTERM\nx', failed: 'x'.repeat(400), ms: 'soon' })).toEqual({ id: 'job-1', status: null, signal: null, failed: 'x'.repeat(300), ms: 0 });
  });

  test('a turn stream is read only when it is a plain id', () => {
    expect(turnStreamOf('strm0000001')).toBe('strm0000001');
    for (const raw of ['short', 'strm0000001\nx', '../strm00001', 11, undefined, null]) expect(turnStreamOf(raw)).toBeNull();
  });
});
