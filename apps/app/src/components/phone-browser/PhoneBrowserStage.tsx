import { lazy, type ReactNode, Suspense } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { AUDIO_BAR } from '../discussions/AudioBar.js';
import { side } from '../ui/edges.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { closePhoneBrowser, showPhoneBrowser, usePhoneStage, usePhoneView, type PhoneStage } from '../../lib/phone-browser.js';
import { phoneHost, phoneMood } from '../../lib/phone-state.js';
import { PhoneStatus } from './PhoneStatus.js';

const PhoneBrowser = lazy(() => import('./PhoneBrowser.js').then((module) => ({ default: module.PhoneBrowser })));

const styles = StyleSheet.create({ open: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 } });

const expand = (): void => { showPhoneBrowser(true); };

function Bar({ stage, top }: { stage: PhoneStage; top: number }): ReactNode {
  const palette = useKitPalette();
  const view = usePhoneView(stage.session);
  return (
    <Row height={AUDIO_BAR + top} align="center" gap={12} padding={{ x: PANE_GUTTER, top }} background={palette.bg} border={{ bottom: side(palette.border) }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Show the phone browser" onPress={expand} style={styles.open}>
        <Icon name="globe" size={ICON_SIZE.md} color={palette.link} />
        <Column weight={1} minWidth={0}>
          <Text size="xs" fontWeight="semibold" numberOfLines={1}>{phoneHost(view)}</Text>
          <Row><PhoneStatus mood={phoneMood(view, stage.state)} step={view.step} /></Row>
        </Column>
      </Pressable>
      <Row><Button size="sm" color="secondary" label="Stop" accessibilityLabel="Stop the phone browser" onPress={closePhoneBrowser} /></Row>
    </Row>
  );
}

export function PhoneBrowserBar({ top }: { top: number }): ReactNode {
  const stage = usePhoneStage();
  return stage === null ? null : <Bar stage={stage} top={top} />;
}

export function PhoneBrowserStage({ top }: { top: number }): ReactNode {
  const stage = usePhoneStage();
  if (stage === null) return null;
  return <Suspense fallback={null}><PhoneBrowser key={stage.session.serial} stage={stage} top={top} /></Suspense>;
}
