import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { bodyField, readJsonBody } from '@metro-labs/http/api-http';
import type { KeySource } from '@metro-labs/http/user-token';
import type { Database } from './db/client.js';
import { memberNews } from './db/memberships.js';
import { handleTable, type Caller, type TableRoute } from './server-route.js';

interface NewsDeps {
  keys: KeySource;
  db: () => Database;
}

const NEWS = [
  { id: 1, date: '2026-12-28', title: 'Spot a match in search', text: 'Search results highlight the words you typed.' },
  { id: 2, date: '2026-12-28', title: 'Zoom in on pictures', text: 'Use the mouse wheel to zoom in on an open picture. Click outside it to close it.' },
  { id: 3, date: '2026-12-29', title: 'Open Metro links on your phone', text: 'A metro:// link takes you straight to the matching page in the app.' },
  { id: 4, date: '2026-12-29', title: 'Why Claude Code is asking', text: 'When Claude Code asks for permission, you can see the reason in the chat.' },
  { id: 5, date: '2026-12-30', title: 'One offline message', text: 'When your device loses its connection, a single banner appears instead of marking each agent offline.' },
  { id: 6, date: '2026-12-30', title: 'Updates wait for chats', text: 'Metro waits up to six hours for chats and their workers to finish before restarting after an update.' },
  { id: 7, date: '2026-12-30', title: 'Access by member', text: 'Admins can open a member in Organization to manage their agents, connectors, skills, memory collections and Gateway access.', page: 'organization' },
  { id: 8, date: '2026-12-30', title: 'Keep listening', text: 'Audio from a chat keeps playing when you switch chats or open another page.' },
  { id: 9, date: '2026-12-30', title: 'Manage chat labels and statuses', text: 'Admins can add, rename or remove projects, statuses and labels in Organization. Saved filters follow those changes.', page: 'organization' },
  { id: 10, date: '2026-12-30', title: 'Chats on a board', text: 'Choose Board in View options to see chats in columns. Drag a chat to another column to change its status, project, label or priority.', page: 'chat-home' },
].reverse();

const LATEST = Math.max(...NEWS.map((change) => change.id));

async function newsFor(deps: NewsDeps, { owner, session }: Caller, through?: number) {
  const marker = await memberNews(deps.db(), owner, session.userId, through);
  const joined = new Date(marker.joined).toISOString().slice(0, 10);
  const before = NEWS.find((change) => change.date < joined)?.id ?? 0;
  return { news: NEWS, read: Math.max(before, marker.read ?? 0) };
}

const ROUTES: TableRoute<NewsDeps>[] = [{
  path: /^\/api\/news\/?$/,
  methods: {
    GET: (deps, caller) => newsFor(deps, caller),
    PUT: async (deps, caller, _params, req) => {
      const id = bodyField(await readJsonBody(req, 1024), 'id');
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new ApiError('expected a change number', 400);
      return newsFor(deps, caller, Math.min(id, LATEST));
    },
  },
}];

export function handleNewsRequest(req: IncomingMessage, res: ServerResponse, deps: NewsDeps): boolean {
  return handleTable(req, res, deps, ROUTES, { label: 'news' });
}
