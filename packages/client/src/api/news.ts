import { builtInDaemon } from '../auth/daemon.js';
import { filled, isRecord, kept, str, unexpected } from '../read.js';
import { call, JSON_HEADERS } from './client.js';

export interface Change {
  id: number;
  date: string;
  title: string;
  text: string;
  page?: 'organization' | 'chat-home';
}

export interface News {
  news: Change[];
  read: number;
}

const changeNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function changeOf(raw: unknown): Change | null {
  if (!isRecord(raw) || !changeNumber(raw.id) || raw.id === 0) return null;
  const date = str(raw.date);
  const title = filled(raw.title);
  const text = filled(raw.text);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || title === null || text === null) return null;
  return { id: raw.id, date, title, text, ...(raw.page === 'organization' || raw.page === 'chat-home' ? { page: raw.page } : {}) };
}

export function newsOf(raw: unknown): News {
  if (!isRecord(raw) || !Array.isArray(raw.news) || !changeNumber(raw.read)) throw unexpected();
  return { news: kept(raw.news, changeOf), read: raw.read };
}

const base = (): string => `${builtInDaemon()}/api/news`;

export async function fetchNews(): Promise<News> {
  return newsOf(await call({ method: 'GET', base: base() }));
}

export async function markNewsRead(id: number): Promise<News> {
  return newsOf(await call({ method: 'PUT', base: base(), headers: JSON_HEADERS, body: JSON.stringify({ id }) }));
}
