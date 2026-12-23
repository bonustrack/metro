import type { ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { DropdownMenuSheet } from '@stage-labs/kit/react-native/menu';
import { Modal } from '@stage-labs/kit/react-native/modal';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { side } from '../ui/edges.js';
import { useIsNarrow, useIsTouch } from '../../lib/media.js';

const WIDTH = 480;
const styles = StyleSheet.create({
  panel: { position: 'absolute', top: 0, right: 0, bottom: 0, width: WIDTH, maxWidth: '100%' },
});

export function ModelPane({ children, close }: { children: ReactNode; close: () => void }): ReactNode {
  const { height } = useWindowDimensions();
  const palette = useKitPalette();
  const narrow = useIsNarrow();
  const touch = useIsTouch();
  if (narrow && touch) return (
    <DropdownMenuSheet open onClose={close} background={palette.bg} avoidKeyboard>
      <Column height={Math.min(580, Math.round(height * 0.84))}>{children}</Column>
    </DropdownMenuSheet>
  );
  return (
    <Modal open onClose={close} animationType="none" backdropColor="transparent" fullBleedPanel>
      <Pressable accessible={false} onPress={close} style={StyleSheet.absoluteFill} />
      <Column style={styles.panel} border={{ left: side(palette.border) }} background={palette.bg}>
        {children}
      </Column>
    </Modal>
  );
}
