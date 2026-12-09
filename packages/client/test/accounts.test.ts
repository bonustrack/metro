import { describe, expect, test } from 'bun:test';
import {
  allowsEveryone,
  chatApprovals,
  groupAccounts,
  stationFields,
  type AccountRow,
} from '../src/api/accounts.js';

const PAYLOAD = {
  'telegram-bot': [
    { id: 'ada-tg', owner: 'ada', agentId: 'agent000001' },
    { id: 'bob-tg', owner: 'bob', agentId: 'agent000002' },
  ],
  'discord-bot': [{ id: 'ada-dc', token: 'mk_fake_never_shown', agentId: 'agent000001' }],
  line: [],
};

describe('groupAccounts', () => {
  test('the agent id the daemon stamps is never rendered as a field', () => {
    const telegramBot = groupAccounts(PAYLOAD).find((g) => g.station === 'telegram-bot');
    expect(telegramBot?.rows[0]?.fields.map((f) => f.label)).toEqual(['id', 'owner']);
  });

  test('secret-looking fields are still stripped', () => {
    const discordBot = groupAccounts(PAYLOAD).find((g) => g.station === 'discord-bot');
    expect(discordBot?.rows[0]?.fields.map((f) => f.label)).toEqual(['id']);
  });

  test('forwarding shows only as its host, never among the details', () => {
    const [group] = groupAccounts({ 'telegram-bot': [{ id: 'tg1', handle: '@pat_bot', forward: { host: 'n8n.anderra.ch' } }, { id: 'tg2', forward: {} }] });
    expect(group?.rows.map((r) => r.forward)).toEqual(['n8n.anderra.ch', null]);
    expect(group?.rows[0]?.fields.map((f) => f.label)).toEqual(['id', 'handle']);
  });

  test('the station-local account id is kept for detaching, never invented', () => {
    const groups = groupAccounts(PAYLOAD);
    expect(
      groups.find((g) => g.station === 'telegram-bot')?.rows.map((r) => r.id),
    ).toEqual(['ada-tg', 'bob-tg']);
    expect(groupAccounts({ 'telegram-bot': [{ owner: 'ada' }] })[0]?.rows[0]?.id).toBeNull();
  });
});

describe('stationFields', () => {
  const row = (fields: Record<string, string>): AccountRow => ({
    id: 'a1-0001',
    fields: Object.entries(fields).map(([label, value]) => ({ label, value })),
  });

  test('identity fields are pulled out and never repeated in the details', () => {
    const f = stationFields(
      row({
        handle: '@metro30593bot',
        url: 'https://t.me/metro30593bot',
        botId: '8798949149',
        connected: 'true',
      }),
    );
    expect(f.handle).toBe('@metro30593bot');
    expect(f.url).toBe('https://t.me/metro30593bot');
    expect(f.details.map((d) => d.label)).toEqual(['botId', 'connected']);
  });

  test('a field the daemon could not fill is dropped, not shown as a dash', () => {
    const f = stationFields(row({ owner: '-', username: 'Metro', env: '' }));
    expect(f.details.map((d) => d.label)).toEqual(['username']);
  });

  test('a missing handle or url is undefined rather than a dash', () => {
    const f = stationFields(row({ handle: '-', inboxId: 'a254b84f' }));
    expect(f.handle).toBeUndefined();
    expect(f.url).toBeUndefined();
    expect(f.details.map((d) => d.label)).toEqual(['inboxId']);
  });

  test('every detail an xmtp account carries survives, in order', () => {
    const f = stationFields(
      row({
        handle: '0x0bA043c6',
        url: 'https://stage.box/#/0x0bA043c6',
        address: '0x0bA043c6',
        inboxId: 'a254b84f',
        env: 'production',
      }),
    );
    expect(f.details.map((d) => d.label)).toEqual(['address', 'inboxId', 'env']);
  });
});

describe('who a station listens to, as the page reads it', () => {
  test('the allowlist rides on the row instead of the detail fields, and a missing one means everyone', () => {
    const [group] = groupAccounts({
      'telegram-bot': [
        { id: 't1', agentId: 'agent000001', allowlist: ['4242'], handle: 'bot' },
        { id: 't2', agentId: 'agent000001', allowlist: ['*'] },
        { id: 't3', agentId: 'agent000001' },
      ],
    });
    const rows = group?.rows ?? [];
    expect(rows[0]?.allowlist).toEqual(['4242']);
    expect(rows[0]?.fields.some((f) => f.label === 'allowlist')).toBe(false);
    expect(allowsEveryone(rows[0]?.allowlist ?? null)).toBe(false);
    expect(allowsEveryone(rows[1]?.allowlist ?? null)).toBe(true);
    expect(rows[2]?.allowlist).toBeNull();
    expect(allowsEveryone(rows[2]?.allowlist ?? null)).toBe(true);
  });
});

describe('a station switched off', () => {
  test('carries enabled false on the row and keeps it out of the detail fields; an absent flag means on', () => {
    const [group] = groupAccounts({ 'telegram-bot': [{ id: 't1', agentId: 'agent000001', enabled: false }, { id: 't2', agentId: 'agent000001' }] });
    const rows = group?.rows ?? [];
    expect(rows[0]?.enabled).toBe(false);
    expect(rows[0]?.fields.some((f) => f.label === 'enabled')).toBe(false);
    expect(rows[1]?.enabled).toBe(true);
  });
});

describe('which boxes still take approvals in chat', () => {
  test('only a daemon known to be older than beta.333 has approvers; an unknown or newer one does not', () => {
    expect(chatApprovals('0.1.0-beta.332')).toBe(true);
    expect(chatApprovals('0.1.0-beta.333')).toBe(false);
    expect(chatApprovals('0.1.0-beta.340')).toBe(false);
    expect(chatApprovals('0.1.0')).toBe(false);
    expect(chatApprovals(null)).toBe(false);
    expect(chatApprovals(undefined)).toBe(false);
    expect(chatApprovals('not a version')).toBe(false);
  });
});
