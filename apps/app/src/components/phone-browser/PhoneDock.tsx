import type { ReactNode } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { PhoneView } from '@metro-labs/client/phone/phone';
import { IconPress } from '../discussions/IconPress.js';
import { side } from '../ui/edges.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { closePhoneBrowser, type PhoneSession } from '../../lib/phone-browser.js';
import { phoneWords, type PhoneMood } from '../../lib/phone-state.js';
import { PhoneStatus } from './PhoneStatus.js';
import { PhoneStop } from './PhoneStop.js';

const HEIGHT = 64;
const NAME_MAX = 12;

interface PhoneDockProps {
  session: PhoneSession;
  view: PhoneView;
  mood: PhoneMood;
}

function Person({ session: { phone, chat }, view }: Omit<PhoneDockProps, 'mood'>): ReactNode {
  const { link, sub } = useKitPalette();
  const tab = view.tabs.find(({ id }) => id === view.active);
  const back = tab?.canGoBack === true;
  const forward = tab?.canGoForward === true;
  return (
    <>
      <IconPress icon="chevronLeft" label="Page before" color={back ? link : sub} disabled={!back} onPress={() => { phone.io.go(view.active, 'back'); }} />
      <IconPress icon="chevronRight" label="Page after" color={forward ? link : sub} disabled={!forward} onPress={() => { phone.io.go(view.active, 'forward'); }} />
      <Column weight={1} />
      <Row><Button size="md" color="primary" label={chat.name.length > NAME_MAX ? 'Give back' : `Give back to ${chat.name}`} onPress={() => { phone.giveBack(); }} /></Row>
      <PhoneStop />
    </>
  );
}

function Agent({ session: { phone, chat }, view, mood }: PhoneDockProps): ReactNode {
  return (
    <>
      <PhoneStatus mood={mood} title={chat.name} text={phoneWords(mood, view.step)} />
      {mood === 'ended' || view.tabs.length === 0 ? null : <Row><Button size="md" color="secondary" label="Take over" onPress={() => { phone.takeOver(); }} /></Row>}
      {mood === 'ended' ? <Row><Button size="md" color="secondary" label="Close" onPress={closePhoneBrowser} /></Row> : <PhoneStop />}
    </>
  );
}

export function PhoneDock({ session, view, mood }: PhoneDockProps): ReactNode {
  const palette = useKitPalette();
  return (
    <Row height={HEIGHT} align="center" gap={mood === 'person' ? 16 : 10} padding={{ x: PANE_GUTTER }} background={palette.bg} border={{ top: side(palette.border) }}>
      {mood === 'person' ? <Person session={session} view={view} /> : <Agent session={session} view={view} mood={mood} />}
    </Row>
  );
}
