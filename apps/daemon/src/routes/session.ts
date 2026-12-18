import type { IncomingMessage, ServerResponse } from 'node:http';
import { sessionRoute } from '@metro-labs/http/api-http';

const PATH = '/api/session';

export function handleSessionApiRequest(req: IncomingMessage, res: ServerResponse): boolean {
  return sessionRoute(req, res, { methods: { [PATH]: ['GET'] }, admin: false, label: 'session' }, (session) => Promise.resolve({ subject: session.subject, role: session.role }));
}
