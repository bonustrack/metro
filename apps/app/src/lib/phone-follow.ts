import { useEffect } from 'react';
import { AppState } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import type { PhoneSession } from './phone-browser.js';
import { logError } from './log.js';
import { phonePage } from './phone-page.js';

const AWAKE = 'phone-browser';
const AWAY = 'The person left the Metro app on their phone, and the phone browser works only while it is open. Ask them in the chat to come back to it.';

export function usePhoneFollow({ phone, link, pages }: PhoneSession, on: boolean): void {
  useEffect(() => {
    const rest = (): void => { phone.rest(); };
    const listening = [
      AppState.addEventListener('memoryWarning', rest),
      AppState.addEventListener('change', (next) => {
        if (next === 'active') link.connect();
        if (next !== 'background') return;
        phone.interrupt(AWAY);
        link.away();
      }),
      phonePage?.addListener('onTight', rest),
      phonePage?.addListener('onBlocked', ({ tag }) => {
        for (const [id, page] of pages) if (page.tag() === tag) phone.blocked(id);
      }),
    ];
    return () => { for (const one of listening) one?.remove(); };
  }, [phone, link, pages]);
  useEffect(() => {
    if (!on) return undefined;
    activateKeepAwakeAsync(AWAKE).catch(logError('phone browser'));
    return () => { deactivateKeepAwake(AWAKE).catch(logError('phone browser')); };
  }, [on]);
}
