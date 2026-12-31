import { type ReactNode, useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, StyleSheet, View, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import type { MenuItem } from '../Dropdown.js';
import { PHONE_PAD } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import { clearPhoneData, reopenPhoneBrowser, showPhoneBrowser, usePhoneView, type PhoneSession, type PhoneStage } from '../../lib/phone-browser.js';
import { usePhoneFollow } from '../../lib/phone-follow.js';
import { phoneMood } from '../../lib/phone-state.js';
import { PhoneHeader } from './PhoneHeader.js';
import { PhonePages } from './PhonePages.js';
import { PhoneSites } from './PhoneSites.js';

const styles = StyleSheet.create({
  stage: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  away: { opacity: 0.005 },
  fill: { flex: 1 },
  none: { display: 'none' },
});
const AWAY: ViewProps = { pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' };

function useBackButton({ phone }: PhoneSession, on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    const listening = BackHandler.addEventListener('hardwareBackPress', () => {
      const { active, view } = phone;
      if (view.control === 'person' && active?.canGoBack === true) phone.io.go(active.id, 'back');
      else showPhoneBrowser(false);
      return true;
    });
    return () => { listening.remove(); };
  }, [phone, on]);
}

function Ended({ session, why }: { session: PhoneSession; why: string }): ReactNode {
  return (
    <Column weight={1} justify="center" padding={PHONE_PAD}>
      <StateBlock icon="globe" title="The phone browser stopped" text={why} action={{ label: 'Open again', primary: true, onPress: () => { reopenPhoneBrowser(session); } }} />
    </Column>
  );
}

export function PhoneBrowser({ stage: { session, state, why, full }, top }: { stage: PhoneStage; top: number }): ReactNode {
  const palette = useKitPalette();
  const insets = useSafeAreaInsets();
  const view = usePhoneView(session);
  const [sites, setSites] = useState(false);
  const clear = useConfirm(() => clearPhoneData(session), 'The browsing data was not cleared.');
  usePhoneFollow(session, state === 'on');
  useBackButton(session, full);
  const menu: MenuItem[] = [
    { label: 'Sites', icon: 'shield', onSelect: () => { setSites(true); } },
    { label: 'Clear browsing data', icon: 'trash', danger: true, onSelect: clear.show },
  ];
  const frame = { top, paddingTop: top > 0 ? 0 : insets.top, paddingBottom: insets.bottom, backgroundColor: palette.bg };
  return (
    <View {...(full ? null : AWAY)} style={StyleSheet.flatten([styles.stage, frame, full ? null : styles.away])}>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={top} enabled={full && view.control === 'person'} style={styles.fill}>
        <PhoneHeader session={session} view={view} mood={phoneMood(view, state)} menu={menu} />
        {state === 'ended' ? <Ended session={session} why={why} /> : <PhonePages session={session} view={view} />}
        {sites ? <PhoneSites sites={session.phone.sites} agent={session.chat.name} onClose={() => { setSites(false); }} /> : null}
      </KeyboardAvoidingView>
      {clear.open ? <ConfirmDialog confirming={clear} title="Clear browsing data?" lines={['Every tab closes, and you are signed out of every site you used in a phone browser on this phone. The list of allowed sites stays.']} action="Clear" /> : null}
    </View>
  );
}
