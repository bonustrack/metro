import { log } from '@metro-labs/core/log';
import { filled } from '@metro-labs/http/user-token';
import type { Database } from '../db/client.js';
import { dropPushTokens, pushTokensOf } from '../db/push-devices.js';
import { startPushOutbox } from './outbox.js';
import { PushSender } from './sender.js';

export function startPhonePush(db: () => Database, members: (owner: string) => Promise<string[]>): void {
  const accessToken = filled(process.env.EXPO_ACCESS_TOKEN);
  const sender = new PushSender({
    fetch: (url, init) => fetch(url, init),
    accessToken,
    members,
    devices: { tokensOf: (users) => pushTokensOf(db(), users), drop: (tokens) => dropPushTokens(db(), tokens) },
    now: () => Date.now(),
  });
  startPushOutbox({ db, sender, now: () => Date.now() });
  log.info({ expoAccessToken: accessToken !== null }, 'api: phone notifications are on');
}
