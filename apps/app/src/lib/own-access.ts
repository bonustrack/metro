import type { AccessApproval } from '@metro-labs/client/api/access';
import type { Selection } from '@metro-labs/client/selection';
import { remoteConnector, type NamedConnector } from './approval-note.js';

export const ACCESS_TITLE = 'Your access';

export const ACCESS_HOME: Selection = { kind: 'access' };

export const APP_RUNS = 'The app';

interface ListedConnector {
  id: string;
  name: string;
  url: string;
  verifiedAt?: string | null;
}

export interface ConnectorsRead {
  data?: { connectors: ListedConnector[] } | undefined;
  error: unknown;
}

export function accessConnector(found: AccessApproval, read: ConnectorsRead): NamedConnector | null | undefined {
  const listed = read.data?.connectors.find((one) => one.id === found.connector);
  if (listed !== undefined) return { name: listed.name, url: listed.url, id: listed.id, verifiedAt: listed.verifiedAt ?? null };
  if (read.data === undefined && (read.error === null || read.error === undefined)) return undefined;
  return remoteConnector(found);
}

export const accessApprovalLink = (id: string): Selection => ({ kind: 'access-approval', id });

interface Read<T> {
  data?: T | undefined;
  error: unknown;
}

export type AccessPageState = 'loading' | 'failed' | 'missing' | 'ready';

const failed = (read: Read<unknown>): boolean => read.error !== null && read.error !== undefined;

function approvalsSettled(approvals: Read<readonly unknown[] | null>, connectors: Read<unknown>): boolean {
  if (approvals.data === undefined) return failed(approvals);
  return approvals.data === null || approvals.data.length === 0 || connectors.data !== undefined || failed(connectors);
}

export function accessPageState(access: Read<unknown>, approvals: Read<readonly unknown[] | null>, connectors: Read<unknown>): AccessPageState {
  if (access.data === null) return 'missing';
  if (access.data === undefined) return failed(access) ? 'failed' : 'loading';
  return approvalsSettled(approvals, connectors) ? 'ready' : 'loading';
}
