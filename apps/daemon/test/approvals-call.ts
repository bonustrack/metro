import type { Daemon } from './http-harness.ts';
import { auth, authAs, TEST_OWNER } from './identity-helper.ts';

export interface PageAnswer {
  status: number;
  body: Record<string, unknown>;
}

export async function approvalsCall(page: Daemon | undefined, method: string, path: string, body?: unknown, as?: string, role: 'admin' | 'member' = 'member'): Promise<PageAnswer> {
  if (page === undefined) throw new Error('no page daemon');
  const res = await fetch(`${page.base}/api/approvals${path}`, {
    method,
    headers: { authorization: as === undefined ? await auth(TEST_OWNER, role) : await authAs(TEST_OWNER, as, role), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
