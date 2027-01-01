import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { PHONE_PAD } from '../ui/sizes.js';
import { showPhoneBrowser, type PhoneSession } from '../../lib/phone-browser.js';
import { PhoneAddress } from './PhoneAddress.js';

const SITES_SHOWN = 6;

export function PhoneStart({ session: { phone, chat } }: { session: PhoneSession }): ReactNode {
  const sites = phone.sites.list().filter(({ choice }) => choice === 'always').slice(-SITES_SHOWN).reverse();
  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <Column gap={16} padding={PHONE_PAD}>
        <PhoneAddress phone={phone} url="" />
        {sites.length === 0 ? null : (
          <Row gap={8} wrap>
            {sites.map(({ host }) => <Button key={host} size="sm" color="secondary" label={host} onPress={() => { phone.visit(host); }} />)}
          </Row>
        )}
        <Text size="xs" color="secondary">{`Or ask ${chat.name} in the chat to open a page for you.`}</Text>
        <Row><Button size="sm" color="secondary" label="Back to the chat" onPress={() => { showPhoneBrowser(false); }} /></Row>
      </Column>
    </ScrollView>
  );
}
