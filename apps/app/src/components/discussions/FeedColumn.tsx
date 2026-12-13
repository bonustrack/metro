import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { CENTER_SELF, WEB } from '../../lib/style.js';
import { CHAT_WIDTH } from '../ui/sizes.js';

export const FEED_GUTTER = 18;
export const MESSAGE_GAP = 32;
export const FEED_TOP = 24;
export const LAST_MESSAGE_ROOM = 48;
export const FEED_MAX = CHAT_WIDTH + 2 * FEED_GUTTER;

export function FeedColumn({ children }: { children: ReactNode }): ReactNode {
  return (
    <Column weight={WEB ? 1 : undefined} gap={MESSAGE_GAP} width="100%" maxWidth={FEED_MAX} padding={{ x: FEED_GUTTER, top: FEED_TOP, bottom: LAST_MESSAGE_ROOM }} style={CENTER_SELF}>
      {children}
    </Column>
  );
}
