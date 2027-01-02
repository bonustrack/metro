import { lazy, type ReactNode, Suspense } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { AUDIO_BAR } from '../discussions/AudioBar.js';
import { side } from '../ui/edges.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { showPhoneBrowser, usePhoneStage, usePhoneView, type PhoneStage } from '../../lib/phone-browser.js';
import { phoneHost, phoneLine, phoneMood } from '../../lib/phone-state.js';
import { PhoneStatus } from './PhoneStatus.js';
import { PhoneStop } from './PhoneStop.js';

const PhoneBrowser = lazy(() => import('./PhoneBrowser.js').then((module) => ({ default: module.PhoneBrowser })));

const styles = StyleSheet.create({ open: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' } });

const expand = (): void => { showPhoneBrowser(true); };

function Bar({ stage, top }: { stage: PhoneStage; top: number }): ReactNode {
  const palette = useKitPalette();
  const view = usePhoneView(stage.session);
  const mood = phoneMood(view, stage.state);
  return (
    <Row height={AUDIO_BAR + top} align="center" gap={10} padding={{ x: PANE_GUTTER, top }} background={palette.bg} border={{ bottom: side(palette.border) }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Show the phone browser" onPress={expand} style={styles.open}>
        <PhoneStatus mood={mood} title={phoneHost(view)} text={phoneLine(stage.session.chat.name, mood, view.step)} />
      </Pressable>
      <Row><Button size="md" color="secondary" label="Open" onPress={expand} /></Row>
      <PhoneStop />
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
