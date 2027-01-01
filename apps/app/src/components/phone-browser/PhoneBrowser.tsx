import { type ReactNode, useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, StyleSheet, View, type ViewProps } from 'react-native';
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
  away: Platform.OS === 'android' ? {} : { opacity: 0.005 },
  fill: { flex: 1 },
});
const AWAY: ViewProps = { pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' };

function useBackButton({ phone }: PhoneSession, on: boolean, sites: boolean, setSites: (open: boolean) => void): void {
  useEffect(() => {
    if (!on) return undefined;
    const listening = BackHandler.addEventListener('hardwareBackPress', () => {
      const { active, view } = phone;
      if (sites) setSites(false);
      else if (view.control === 'person' && active?.canGoBack === true) phone.io.go(active.id, 'back');
      else showPhoneBrowser(false);
      return true;
    });
    return () => { listening.remove(); };
  }, [phone, on, sites, setSites]);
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
  useBackButton(session, full, sites, setSites);
  const menu: MenuItem[] = [
    { label: 'Sites', icon: 'shield', onSelect: () => { setSites(true); } },
    { label: 'Clear browsing data', icon: 'trash', danger: true, onSelect: clear.show },
  ];
  const frame = { top, paddingTop: top > 0 ? 0 : insets.top, paddingBottom: insets.bottom, backgroundColor: palette.bg };
  return (
    <View {...(full ? null : AWAY)} style={StyleSheet.flatten([styles.stage, frame, full ? null : styles.away])}>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={top} enabled={full && view.control === 'person'} style={styles.fill}>
        <PhoneHeader session={session} view={view} mood={phoneMood(view, state)} menu={menu} />
        <View style={styles.fill}>
          {state === 'ended' ? <Ended session={session} why={why} /> : <PhonePages session={session} view={view} />}
          {sites && view.prompt === null ? <PhoneSites sites={session.phone.sites} agent={session.chat.name} onClose={() => { setSites(false); }} /> : null}
        </View>
      </KeyboardAvoidingView>
      {clear.open ? <ConfirmDialog confirming={clear} title="Clear browsing data?" lines={['Every tab closes, and you are signed out of every site you used in a phone browser on this phone. The list of allowed sites stays.']} action="Clear" /> : null}
    </View>
  );
}
