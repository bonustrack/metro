import { type ReactNode, useState } from 'react';
import { Pressable } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { copyText } from '../lib/clipboard.js';
import { logError } from '../lib/log.js';
import { Icon } from './Icon.js';
import { topTip } from './shell/RailTip.js';
import { ICON_SIZE } from './ui/sizes.js';

const SHOWN_MS = 1_500;

export function CopyMark({ text, label }: { text: string; label: string }): ReactNode {
  const palette = useKitPalette();
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    copyText(text)
      .then((done) => {
        setCopied(done);
        setTimeout(() => { setCopied(false); }, SHOWN_MS);
      })
      .catch(logError('copy'));
  };
  const tip = topTip(copied ? 'Copied' : 'Copy');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={copied ? 'Copied' : label} hitSlop={8} onPress={copy} onHoverIn={tip.onHoverIn} onHoverOut={tip.onHoverOut}>
      <Icon name={copied ? 'check' : 'copy'} size={ICON_SIZE.sm} color={palette.sub} />
    </Pressable>
  );
}
