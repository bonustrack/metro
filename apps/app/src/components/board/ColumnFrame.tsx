import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { BLOCK_RADIUS_DEFAULT } from '@stage-labs/kit/tokens';
import { BOARD_COLUMN_WIDTH } from '../../lib/chat-board.js';

export const COLUMN_PADDING = 10;
export const CARD_GAP = 8;
export const HEADER_PADDING = { left: 4, right: 4 + COLUMN_PADDING, y: 2 } as const;

const styles = StyleSheet.create({ frame: { borderWidth: 1, flexShrink: 1, minHeight: 0 } });

export function ColumnFrame({ over = false, children }: { over?: boolean; children: ReactNode }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column width={BOARD_COLUMN_WIDTH} gap={CARD_GAP} padding={{ y: COLUMN_PADDING, left: COLUMN_PADDING }} background={palette.border} radius={BLOCK_RADIUS_DEFAULT} style={[styles.frame, { borderColor: over ? palette.link : 'transparent' }]}>
      {children}
    </Column>
  );
}
