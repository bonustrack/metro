import {
  makeAccountStore,
  resolveAccountId,
  type Die,
} from '@metro-labs/core/stations/account-store';
import { Line } from '@metro-labs/core/lines';
import type { WhatsAppAccount } from './types.js';

function validateAccount(a: WhatsAppAccount, die: Die): void {
  if (!a.phone || typeof a.phone !== 'string')
    die(`account '${a.id}' missing phone`);
}

export const { loadAccounts } = makeAccountStore<WhatsAppAccount>({
  prefix: 'whatsapp',
  validate(raw, die) {
    for (const a of raw) validateAccount(a, die);
  },
});

export const accounts = new Map<string, WhatsAppAccount>();

export function accountFor(args: { account?: string; line?: string }): string {
  return resolveAccountId(accounts, args, (line) => targetOf(line)?.accountId);
}

export function lineOf(accountId: string, jid: string): string {
  return `metro://whatsapp/${accountId}/${jid}`;
}

export function targetOf(line: string): { accountId: string; jid: string } | undefined {
  const p = Line.parseWhatsapp(line);
  return p ? { accountId: p.accountId, jid: p.resource } : undefined;
}
