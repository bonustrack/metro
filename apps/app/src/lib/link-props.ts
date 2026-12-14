import { Platform } from 'react-native';
import { goHash } from './nav.js';
import { openExternal } from './open.js';

interface Click {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  preventDefault: () => void;
}

const WEB = Platform.OS === 'web';
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };

const held = (click: Click): boolean => [click.metaKey, click.ctrlKey, click.shiftKey, click.altKey].includes(true);

export const outLinkProps = (url: string): object => (WEB ? { href: url, hrefAttrs: NEW_TAB } : { onPress: () => { openExternal(url); } });

export function pageLinkProps(hash: string): object {
  if (!WEB) return { onPress: () => { goHash(hash); } };
  const onPress = (click: Click): void => {
    if (held(click)) return;
    click.preventDefault();
    goHash(hash);
  };
  return { href: hash, onPress };
}
