import { describe, expect, test } from 'bun:test';
import { GitHubFailure, GitHubReader } from '../src/github-skills.js';

const SOURCE = { repository: 'acme/agent', ref: 'main', folder: 'skills' };
const TOKEN = `github_pat_${'a'.repeat(40)}`;

function answering(status: number, body: string, headers: Record<string, string>): (url: string, init: RequestInit) => Promise<Response> {
  return () => Promise.resolve(new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } }));
}

async function problem(status: number, body: string, headers: Record<string, string> = {}): Promise<string> {
  const reader = new GitHubReader(SOURCE, TOKEN, answering(status, body, headers));
  const failure = await reader.snapshot(null, null, null).then(() => null, (err: unknown) => err);
  expect(failure).toBeInstanceOf(GitHubFailure);
  return failure instanceof Error ? failure.message : '';
}

describe('a refusal from GitHub', () => {
  test('says the status and GitHub\'s own reason, so an IP allow list reads apart from a dead token', async () => {
    const allow = 'Although you appear to have the correct authorization credentials, the `acme` organization has an IP allow list enabled, and your IP address is not permitted to access this resource.';
    expect(await problem(403, JSON.stringify({ message: allow }))).toBe(`GitHub access was refused (403: "${allow}"). Check the repository, ref, token expiry and organization approval. The loaded skills are kept.`);
    expect(await problem(401, JSON.stringify({ message: 'Bad credentials' }))).toContain('(401: "Bad credentials")');
  });

  test('keeps only the status when GitHub gives no reason it can read', async () => {
    for (const body of ['', 'not json', '[]', '{"message":42}', '{"message":"   "}']) expect(await problem(404, body)).toContain('GitHub access was refused (404).');
    expect(await problem(404, JSON.stringify({ message: 'x'.repeat(5000) }))).toContain('GitHub access was refused (404).');
  });

  test('flattens line breaks and control characters, cuts a long reason and never shows the token', async () => {
    const said = await problem(403, JSON.stringify({ message: `first\nsecond\u2028third\u0000\u200bfourth ${'y'.repeat(400)}` }));
    expect(said).toContain('(403: "first second third fourth y');
    expect(said).not.toMatch(/[\n\u2028\u0000\u200b]/);
    expect(said.match(/"(.*)"/)?.[1]?.length).toBe(300);
    expect(said).not.toContain(TOKEN);
  });

  test('a rate limit still reads as a rate limit, and a plain 403 as a refusal', async () => {
    const limited = 'GitHub rate limit reached. Sync will retry later.';
    expect(await problem(429, '{}')).toBe(limited);
    expect(await problem(403, '{"message":"API rate limit exceeded"}', { 'x-ratelimit-remaining': '0' })).toBe(limited);
    expect(await problem(403, '{}', { 'retry-after': '30' })).toBe(limited);
    expect(await problem(403, '{"message":"Resource not accessible"}', { 'x-ratelimit-remaining': '4999' })).toContain('(403: "Resource not accessible")');
    expect(await problem(500, '{"message":"boom"}')).toBe('GitHub could not provide the skills. The loaded skills are kept.');
  });
});
