import { type MenuItem } from './Dropdown.js';
import { go } from '../lib/nav.js';
import { toggleScheme, type Scheme } from '../lib/scheme-store.js';

export const schemeSwitch = (scheme: Scheme): { label: string; icon: 'sun' | 'moon' } => (scheme === 'dark' ? { label: 'Light mode', icon: 'sun' } : { label: 'Dark mode', icon: 'moon' });

export function accountItems(onLock: () => void, organizations: MenuItem[], scheme: Scheme, ownAccess: boolean): MenuItem[] {
  return [
    { label: 'Account settings', icon: 'user', onSelect: () => { go({ kind: 'settings' }); } },
    ...(ownAccess ? [{ label: 'Your access', icon: 'key' as const, onSelect: () => { go({ kind: 'access' }); } }] : []),
    { ...schemeSwitch(scheme), onSelect: toggleScheme },
    ...organizations.map((item, index) => ({ ...item, separated: index === 0 })),
    { label: 'Log out', icon: 'logout', danger: true, onSelect: onLock },
  ];
}
