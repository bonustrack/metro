import type { TurnView } from '@metro-labs/client/api/chat-turns';
import type { TurnApi } from '../src/lib/chat-turn.ts';

export const turnView = (extra: Partial<TurnView>): TurnView => ({ seq: 1, delivery: 'pending', events: [], parts: null, done: false, state: null, error: null, answers: null, queued: null, ...extra });

export const turnApi = (api: Partial<TurnApi>): TurnApi => ({
  send: () => Promise.resolve({ turn: 't', queued: false }),
  poll: () => Promise.resolve(turnView({ done: true, state: 'done', delivery: 'saved' })),
  stop: () => Promise.resolve(),
  renew: () => Promise.resolve('fresh'),
  upload: () => Promise.resolve(),
  resend: () => Promise.resolve('resent'),
  ...api,
});
