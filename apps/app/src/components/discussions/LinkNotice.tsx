import type { ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { LinkState } from '../../lib/use-linked-message.js';

const WORDS: Record<LinkState, string | null> = {
  here: null,
  reading: 'Looking for the linked message…',
  failed: 'The linked message could not be loaded.',
  missing: 'The linked message is not in this chat.',
};

export function LinkNotice({ state }: { state: LinkState | null }): ReactNode {
  const palette = useKitPalette();
  const words = state === null ? null : WORDS[state];
  if (words === null) return null;
  return (
    <Column padding={{ bottom: 8 }}>
      <Column radius="sm" padding={{ x: 14, y: 8 }} background={palette.border}>
        <Text size="sm" color="secondary" accessibilityLiveRegion="polite">{words}</Text>
      </Column>
    </Column>
  );
}
