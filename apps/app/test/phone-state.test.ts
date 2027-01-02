import { describe, expect, test } from 'bun:test';
import { PHONE_BROWSER_SINCE } from '@metro-labs/client/api/chat-turns';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import type { Capture } from '@metro-labs/client/phone/shots';
import { addressParts, isBlank, mayDrivePhone, phoneCall, phoneHost, phoneLine, phoneMood, phoneWords, seenCapture } from '../src/lib/phone-state.ts';

const live = (version: string | null): ServerStatus => ({ state: 'live', version }) as ServerStatus;
const chat = { access: 'write', guests: [{ id: 'guest' }] } as unknown as Parameters<typeof mayDrivePhone>[0];
const picture = (blank: boolean): Capture => ({ image: '', width: 1, height: 1, blank });

describe('the phone browser in the app', () => {
  test('a member who writes sees it, on a daemon new enough', () => {
    expect(mayDrivePhone(chat, 'me', live(PHONE_BROWSER_SINCE))).toBe(true);
    expect(mayDrivePhone(chat, 'me', live(null))).toBe(true);
    expect(mayDrivePhone(chat, 'me', live('0.1.0-beta.439'))).toBe(false);
    expect(mayDrivePhone(chat, 'me', undefined)).toBe(false);
    expect(mayDrivePhone(chat, 'guest', live(null))).toBe(false);
    expect(mayDrivePhone(chat, undefined, live(null))).toBe(false);
    expect(mayDrivePhone({ ...chat, access: 'read' }, 'me', live(null))).toBe(false);
  });

  test('a call of the agent asks for the phone of the person it answers, while the reply runs', () => {
    const talk = (ok: boolean | null, asker = 'me', phase = 'live', name = 'mcp__metro__phone_browser') =>
      ({ asker, reply: { live: { phase, parts: [{ type: 'tool', id: 'a', name, input: '', result: null, ok }] } } }) as unknown as Parameters<typeof phoneCall>[0];
    expect([null, false, true].map((ok) => phoneCall(talk(ok), 'me'))).toEqual(['unmet', 'unmet', 'made']);
    expect(phoneCall(talk(null, 'other'), 'me')).toBe('none');
    expect(phoneCall(talk(null), undefined)).toBe('none');
    expect(phoneCall(talk(null, 'me', 'done'), 'me')).toBe('none');
    expect(phoneCall(talk(null, 'me', 'live', 'mcp__metro__browser'), 'me')).toBe('none');
  });

  test('the bar says who has control, and what the agent does', () => {
    const agent = { control: 'agent', prompt: null } as const;
    expect(phoneMood(agent, 'connecting')).toBe('connecting');
    expect(phoneMood(agent, 'on')).toBe('agent');
    expect(phoneMood({ ...agent, prompt: { kind: 'site', host: 'example.com' } }, 'on')).toBe('waiting');
    expect(phoneMood({ ...agent, control: 'person' }, 'connecting')).toBe('person');
    expect(phoneMood({ ...agent, control: 'person' }, 'ended')).toBe('ended');
    expect(phoneWords('agent', '')).toBe('Ready');
    expect(phoneWords('agent', 'Reading the page')).toBe('Reading the page');
    expect(phoneWords('person', 'Reading the page')).toBe('You have control');
    expect(phoneHost({ tabs: [], active: '' })).toBe('Phone browser');
  });

  test('the collapsed bar names the agent only for its own steps', () => {
    expect(phoneLine('Emma', 'agent', 'Reading the page')).toBe('Emma: Reading the page');
    expect(phoneLine('Emma', 'person', 'Reading the page')).toBe('You have control');
  });

  test('the address shows the site apart from the rest', () => {
    expect(addressParts('https://www.example.com/')).toEqual({ host: 'example.com', path: '' });
    expect(addressParts('https://shop.example.com/search?q=can')).toEqual({ host: 'shop.example.com', path: '/search?q=can' });
    expect(addressParts('http://example.com?q=1')).toEqual({ host: 'example.com', path: '?q=1' });
    expect(isBlank({ url: '', visit: { url: '', count: 0 } })).toBe(true);
    expect(isBlank({ url: '', visit: { url: 'https://example.com', count: 1 } })).toBe(false);
  });

  test('a page the bar hides is shown for a picture only when the first one is missing or empty', async () => {
    const shown: boolean[] = [];
    const show = (full: boolean): Promise<void> => { shown.push(full); return Promise.resolve(); };
    const answers = (list: (Capture | null)[]) => (): Promise<Capture | null> => Promise.resolve(list.shift() ?? null);
    expect(await seenCapture(answers([picture(false)]), false, show)).toEqual(picture(false));
    expect(await seenCapture(answers([picture(true)]), true, show)).toEqual(picture(true));
    expect(shown).toEqual([]);
    expect(await seenCapture(answers([null, picture(false)]), false, show)).toEqual(picture(false));
    expect(shown).toEqual([true, false]);
    let calls = 0;
    const failing = (): Promise<Capture | null> => { calls += 1; return calls === 1 ? Promise.resolve(null) : Promise.reject(new Error('gone')); };
    expect(await seenCapture(failing, false, show).catch(() => 'failed')).toBe('failed');
    expect(shown.at(-1)).toBe(false);
  });
});
