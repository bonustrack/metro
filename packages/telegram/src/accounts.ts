import {
  makeAccountStore,
  resolveAccountId,
  type Die,
} from '@metro-labs/core/stations/account-store';
import { Line } from '@metro-labs/core/lines';
import type { UserAccount } from './types.js';

function validateAccount(a: UserAccount, die: Die): void {
  if (!a.session || typeof a.session !== 'string')
    die(`account '${a.id}' missing session`);
  if (!Number.isInteger(a.apiId) || (a.apiId ?? 0) <= 0)
    die(`account '${a.id}' missing apiId`);
  if (!a.apiHash || typeof a.apiHash !== 'string')
    die(`account '${a.id}' missing apiHash`);
}

export const { loadAccounts } = makeAccountStore<UserAccount>({
  prefix: 'telegram',
  validate(raw, die) {
    for (const a of raw) validateAccount(a, die);
  },
});

export const accounts = new Map<string, UserAccount>();

export function accountFor(args: { account?: string; line?: string }): string {
  return resolveAccountId(accounts, args, (line) => targetOf(line)?.accountId);
}

export const lineOf = (accountId: string, chatId: number | string, topicId?: number): string =>
  Line.telegram('telegram', accountId, chatId, topicId);

export const targetOf = (line: string): { accountId: string; chatId: number; topicId?: number } | undefined =>
  Line.parseTelegramUser(line) ?? undefined;
