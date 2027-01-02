import { type ReactNode, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { BrowserCursor } from '@metro-labs/core/browser';
import type { PhoneView, TabView } from '@metro-labs/client/phone/phone';
import { LiveCursor } from '../discussions/LiveCursor.js';
import { PHONE_PAD } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import type { Size } from '../../lib/image-zoom.js';
import { isBlank } from '../../lib/phone-state.js';
import { usePhoneFilming, type PhoneSession } from '../../lib/phone-browser.js';
import { PhonePrompt } from './PhonePrompt.js';
import { PhoneStart } from './PhoneStart.js';
import { PhoneTab } from './PhoneTab.js';

const CURSOR = 28;
const EDGE = '#ffffff';

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { flex: 1, overflow: 'hidden' },
  cursor: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
  unseen: { opacity: 0 },
  cover: { ...StyleSheet.absoluteFill },
  failed: { flex: 1, justifyContent: 'center', padding: PHONE_PAD },
});

function Cursor({ at, area }: { at: PhoneView['cursor']; area: Size }): ReactNode {
  const palette = useKitPalette();
  const filming = usePhoneFilming();
  const cursor = useMemo<BrowserCursor>(() => ({ kind: at.kind, x: at.x * area.width, y: at.y * area.height, ...area }), [at, area]);
  return <View style={filming ? [styles.cursor, styles.unseen] : styles.cursor}><LiveCursor cursor={cursor} area={area} size={CURSOR} color={palette.success} edge={EDGE} /></View>;
}

function Cover({ tab, session }: { tab: TabView | undefined; session: PhoneSession }): ReactNode {
  const palette = useKitPalette();
  const blank = tab === undefined || isBlank(tab);
  if (!blank && tab.error === '' && !tab.asleep) return null;
  return (
    <View style={StyleSheet.flatten([styles.cover, { backgroundColor: palette.bg }])}>
      {blank
        ? <PhoneStart session={session} />
        : <View style={styles.failed}><StateBlock icon="globe" title="This page did not load" text={tab.error} action={{ label: 'Try again', onPress: () => { session.phone.reload(tab.id); } }} /></View>}
    </View>
  );
}

export function PhonePages({ session, view }: { session: PhoneSession; view: PhoneView }): ReactNode {
  const [area, setArea] = useState<Size | null>(null);
  const { phone, chat } = session;
  const { tabs, active, control, prompt, cursor } = view;
  const person = control === 'person';
  return (
    <View style={styles.fill}>
      <View pointerEvents={person ? 'auto' : 'none'} style={styles.page} onLayout={({ nativeEvent: { layout } }) => { setArea({ width: layout.width, height: layout.height }); }}>
        {tabs.filter((tab) => !tab.asleep && !isBlank(tab)).map((tab) => <PhoneTab key={tab.id} tab={tab} session={session} shown={tab.id === active} person={person} />)}
        {area === null || person || tabs.every(isBlank) ? null : <Cursor at={cursor} area={area} />}
      </View>
      <Cover tab={tabs.find((tab) => tab.id === active)} session={session} />
      {prompt === null ? null : <PhonePrompt prompt={prompt} agent={chat.name} onChoose={(choice) => { phone.choose(choice); }} />}
    </View>
  );
}
