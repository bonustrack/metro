import { type MenuItem } from './Dropdown.js';
import { go } from '../lib/nav.js';

export function accountItems(onLock: () => void, onNavigate: () => void): MenuItem[] {
  const settings = (): void => {
    onNavigate();
    go({ kind: 'settings' });
  };
  return [
    { label: 'Account settings', icon: 'user', onSelect: settings },
    { label: 'Log out', danger: true, onSelect: onLock },
  ];
}
