import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { BrowserCursor } from '@metro-labs/core/browser';
import type { PhoneView, TabView } from '@metro-labs/client/phone/phone';
import { LiveCursor } from '../discussions/LiveCursor.js';
import { PHONE_PAD } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import type { Size } from '../../lib/image-zoom.js';
import type { PhoneSession } from '../../lib/phone-browser.js';
import { PhonePrompt } from './PhonePrompt.js';
import { PhoneTab } from './PhoneTab.js';

const MARK_MS = 900;

const styles = StyleSheet.create({
  frame: { flex: 1, borderWidth: 3 },
  page: { flex: 1, overflow: 'hidden' },
  mark: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
  unseen: { opacity: 0 },
  cover: { ...StyleSheet.absoluteFill, justifyContent: 'center' },
});

function TapMark({ tap, area }: { tap: PhoneView['tap']; area: Size }): ReactNode {
  const [shown, setShown] = useState(0);
  const cursor = useMemo<BrowserCursor>(() => ({ kind: tap.count === 0 ? 'move' : 'click', x: tap.x * area.width, y: tap.y * area.height, ...area }), [tap, area]);
  useEffect(() => {
    setShown(tap.count);
    const timer = setTimeout(() => { setShown(0); }, MARK_MS);
    return () => { clearTimeout(timer); };
  }, [tap]);
  return <View style={shown === 0 ? [styles.mark, styles.unseen] : styles.mark}><LiveCursor cursor={cursor} area={area} /></View>;
}

function Cover({ tab, agent, onReload }: { tab: TabView | undefined; agent: string; onReload: (id: string) => void }): ReactNode {
  const palette = useKitPalette();
  if (tab !== undefined && tab.error === '' && !tab.asleep) return null;
  return (
    <View style={StyleSheet.flatten([styles.cover, { backgroundColor: palette.bg }])}>
      <Column padding={PHONE_PAD}>
        {tab === undefined
          ? <StateBlock icon="globe" title="No page is open" text={`${agent} opens pages here. Ask for one in the chat.`} />
          : <StateBlock icon="globe" title="This page did not load" text={tab.error} action={{ label: 'Try again', onPress: () => { onReload(tab.id); } }} />}
      </Column>
    </View>
  );
}

export function PhonePages({ session, view }: { session: PhoneSession; view: PhoneView }): ReactNode {
  const palette = useKitPalette();
  const [area, setArea] = useState<Size | null>(null);
  const { phone, chat } = session;
  const { tabs, active, control, prompt, tap } = view;
  const person = control === 'person';
  return (
    <View style={StyleSheet.flatten([styles.frame, { borderColor: person ? palette.border : palette.success }])}>
      <View pointerEvents={person ? 'auto' : 'none'} style={styles.page} onLayout={({ nativeEvent: { layout } }) => { setArea({ width: layout.width, height: layout.height }); }}>
        {tabs.filter((tab) => !tab.asleep).map((tab) => <PhoneTab key={tab.id} tab={tab} session={session} shown={tab.id === active} person={person} />)}
        {area === null || person ? null : <TapMark tap={tap} area={area} />}
      </View>
      <Cover tab={tabs.find((tab) => tab.id === active)} agent={chat.name} onReload={(id) => { phone.reload(id); }} />
      {prompt === null ? null : <PhonePrompt prompt={prompt} agent={chat.name} onChoose={(choice) => { phone.choose(choice); }} />}
    </View>
  );
}
