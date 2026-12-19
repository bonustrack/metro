import { isRecord } from './is-record.js';

export interface JobEnd {
  id: string;
  status: number | null;
  signal: string | null;
  failed?: string;
  ms: number;
}

const JOB_ID_RE = /^job-\d{1,9}$/;
const SIGNAL_RE = /^SIG[A-Z0-9]{1,10}$/;
const FAILED_MAX = 300;

const exitOf = (raw: unknown): number | null => (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 255 ? raw : null);
const msOf = (raw: unknown): number => (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : 0);
const signalOf = (raw: unknown): string | null => (typeof raw === 'string' && SIGNAL_RE.test(raw) ? raw : null);
const failedOf = (raw: unknown): { failed?: string } => (typeof raw === 'string' && raw.trim() !== '' ? { failed: raw.slice(0, FAILED_MAX) } : {});

export function jobEndOf(raw: unknown): JobEnd | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !JOB_ID_RE.test(raw.id)) return null;
  return { id: raw.id, status: exitOf(raw.status), signal: signalOf(raw.signal), ...failedOf(raw.failed), ms: msOf(raw.ms) };
}

export const jobLine = (job: JobEnd): Record<string, unknown> => ({ t: 'job', ...job });
