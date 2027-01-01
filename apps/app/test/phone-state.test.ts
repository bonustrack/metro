import { describe, expect, test } from 'bun:test';
import { PHONE_BROWSER_SINCE } from '@metro-labs/client/api/chat-turns';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import type { Capture } from '@metro-labs/client/phone/shots';
import { mayDrivePhone, phoneHost, phoneMood, phoneWords, seenCapture } from '../src/lib/phone-state.ts';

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

  test('the bar says who has control, and what the agent does', () => {
    const agent = { control: 'agent', prompt: null } as const;
    expect(phoneMood(agent, 'connecting')).toBe('connecting');
    expect(phoneMood(agent, 'on')).toBe('agent');
    expect(phoneMood({ ...agent, prompt: { kind: 'site', host: 'example.com' } }, 'on')).toBe('waiting');
    expect(phoneMood({ ...agent, control: 'person' }, 'connecting')).toBe('person');
    expect(phoneMood({ ...agent, control: 'person' }, 'ended')).toBe('ended');
    expect(phoneWords('agent', '')).toBe('Agent in control');
    expect(phoneWords('agent', 'Reading the page')).toBe('Reading the page');
    expect(phoneWords('person', 'Reading the page')).toBe('You have control');
    expect(phoneHost({ tabs: [], active: '' })).toBe('Phone browser');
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
