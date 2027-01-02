import { type ReactNode, useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Column } from '@stage-labs/kit/react-native/column';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { PhoneView, TabView } from '@metro-labs/client/phone/phone';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import type { MenuItem } from '../Dropdown.js';
import { PHONE_PAD } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import { clearPhoneData, reopenPhoneBrowser, showPhoneBrowser, usePhoneView, type PhoneSession, type PhoneStage } from '../../lib/phone-browser.js';
import { usePhoneFollow } from '../../lib/phone-follow.js';
import { UNREACHED } from '../../lib/style.js';
import { isBlank, phoneMood } from '../../lib/phone-state.js';
import { PhoneDock } from './PhoneDock.js';
import { PhoneHeader } from './PhoneHeader.js';
import { PhonePages } from './PhonePages.js';
import { PhonePlaces } from './PhoneRow.js';
import { PhoneSites } from './PhoneSites.js';

const styles = StyleSheet.create({
  stage: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  fill: { flex: 1 },
});

type Over = 'none' | 'address' | 'sites';

function useBackButton({ phone }: PhoneSession, on: boolean, over: Over, setOver: (over: Over) => void): void {
  useEffect(() => {
    if (!on) return undefined;
    const listening = BackHandler.addEventListener('hardwareBackPress', () => {
      const { active, view } = phone;
      if (over !== 'none') setOver('none');
      else if (view.control === 'person' && active?.canGoBack === true) phone.io.go(active.id, 'back');
      else showPhoneBrowser(false);
      return true;
    });
    return () => { listening.remove(); };
  }, [phone, on, over, setOver]);
}

function Ended({ session, why }: { session: PhoneSession; why: string }): ReactNode {
  return (
    <Column weight={1} justify="center" padding={PHONE_PAD}>
      <StateBlock icon="globe" title="The phone browser stopped" text={why} action={{ label: 'Open again', primary: true, onPress: () => { reopenPhoneBrowser(session); } }} />
    </Column>
  );
}

function Suggestions({ session: { phone }, tabs, onPick }: { session: PhoneSession; tabs: TabView[]; onPick: () => void }): ReactNode {
  const palette = useKitPalette();
  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={StyleSheet.flatten([StyleSheet.absoluteFill, { backgroundColor: palette.bg }])}>
      <Column padding={{ x: PHONE_PAD, bottom: PHONE_PAD }}><PhonePlaces phone={phone} tabs={tabs} onPick={onPick} /></Column>
    </ScrollView>
  );
}

function Body({ stage: { session, state, why }, view, over, onClose }: { stage: PhoneStage; view: PhoneView; over: Over; onClose: () => void }): ReactNode {
  return (
    <View style={styles.fill}>
      {state === 'ended' ? <Ended session={session} why={why} /> : <PhonePages session={session} view={view} />}
      {over === 'address' ? <Suggestions session={session} tabs={view.tabs.filter((tab) => !isBlank(tab))} onPick={onClose} /> : null}
      {over === 'sites' ? <PhoneSites sites={session.phone.sites} agent={session.chat.name} onClose={onClose} /> : null}
    </View>
  );
}

export function PhoneBrowser({ stage, top }: { stage: PhoneStage; top: number }): ReactNode {
  const { session, state, full } = stage;
  const palette = useKitPalette();
  const insets = useSafeAreaInsets();
  const view = usePhoneView(session);
  const [picked, setOver] = useState<Over>('none');
  const over = view.prompt === null && state !== 'ended' ? picked : 'none';
  const clear = useConfirm(() => clearPhoneData(session), 'The browsing data was not cleared.');
  usePhoneFollow(session, state === 'on');
  useBackButton(session, full, over, setOver);
  const menu: MenuItem[] = [
    { label: 'Sites', icon: 'shield', onSelect: () => { setOver('sites'); } },
    { label: 'Clear browsing data', icon: 'trash', danger: true, onSelect: clear.show },
  ];
  const frame = { top, paddingTop: top > 0 ? 0 : insets.top, paddingBottom: insets.bottom, backgroundColor: palette.bg };
  return (
    <View {...(full ? null : UNREACHED)} style={StyleSheet.flatten([styles.stage, frame])}>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={top} enabled={full && (view.control === 'person' || over === 'address')} style={styles.fill}>
        <PhoneHeader session={session} view={view} ended={state === 'ended'} editing={over === 'address'} onEdit={(on) => { setOver(on ? 'address' : 'none'); }} menu={menu} />
        <Body stage={stage} view={view} over={over} onClose={() => { setOver('none'); }} />
        {over === 'address' ? null : <PhoneDock session={session} view={view} mood={phoneMood(view, state)} />}
      </KeyboardAvoidingView>
      {clear.open ? <ConfirmDialog confirming={clear} title="Clear browsing data?" lines={['Every tab closes, and you are signed out of every site you used in a phone browser on this phone. The list of allowed sites stays.']} action="Clear" /> : null}
    </View>
  );
}
