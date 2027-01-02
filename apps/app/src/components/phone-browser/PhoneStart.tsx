import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { PHONE_PAD } from '../ui/sizes.js';
import type { PhoneSession } from '../../lib/phone-browser.js';
import { PhonePlaces } from './PhoneRow.js';

export function PhoneStart({ session: { phone, chat } }: { session: PhoneSession }): ReactNode {
  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <Column padding={{ x: PHONE_PAD, top: 40, bottom: PHONE_PAD }}>
        <Text size="2xl" fontWeight="semibold">Where to?</Text>
        <Text size="md" color="secondary">{`Type an address above, or ask ${chat.name} in the chat.`}</Text>
        <PhonePlaces phone={phone} tabs={[]} />
      </Column>
    </ScrollView>
  );
}
