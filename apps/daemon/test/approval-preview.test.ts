import { describe, expect, test } from 'bun:test';
import { previewMatches } from '../src/approvals/preview.ts';

const LINE = 'metro://agent/agent000001';

describe('a preview and the call that follows it', () => {
  test('match only when the call carries exactly the arguments the preview shows', () => {
    const input = { line: LINE, text: 'hi', nested: { a: [1, 2] } };
    const preview = JSON.stringify(input);
    expect(previewMatches(preview, { nested: { a: [1, 2] }, text: 'hi', line: LINE })).toBe(true);
    expect(previewMatches(preview, { ...input, text: 'hi!' })).toBe(false);
    expect(previewMatches(preview, { ...input, reply_to: 'm1' })).toBe(false);
    expect(previewMatches(preview, { line: LINE, text: 'hi' })).toBe(false);
    for (const unreadable of ['not json', '[]', '"text"', '']) {
      expect(previewMatches(unreadable, {})).toBe(false);
    }
  });
});
