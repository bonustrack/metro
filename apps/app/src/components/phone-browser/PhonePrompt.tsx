import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Prompt } from '@metro-labs/client/phone/driven';
import type { SiteChoice } from '@metro-labs/client/phone/sites';
import { side } from '../ui/edges.js';
import { PHONE_PAD } from '../ui/sizes.js';

const styles = StyleSheet.create({ bottom: { position: 'absolute', left: 0, right: 0, bottom: 0 } });

type Choices = [label: string, choice: SiteChoice][];

const SITE: Choices = [['Allow once', 'once'], ['Always allow on this site', 'always'], ['Read only', 'read'], ['Don’t allow', 'deny']];
const CONFIRM: Choices = [['Yes, do it', 'once'], ['No', 'deny']];

function wordsOf(prompt: Prompt, agent: string): { title: string; text: string; choices: Choices } {
  if (prompt.kind === 'confirm') return { title: `Do this on ${prompt.host}?`, text: `${agent} wants to press “${prompt.what}”.`, choices: CONFIRM };
  return {
    title: `Let ${agent} use ${prompt.host}?`,
    text: 'If you are signed in there, it sees and does what you can. What it reads goes into this chat, for everyone in it. Allow once lasts until you stop the phone browser.',
    choices: SITE,
  };
}

export function PhonePrompt({ prompt, agent, onChoose }: { prompt: Prompt; agent: string; onChoose: (choice: SiteChoice) => void }): ReactNode {
  const palette = useKitPalette();
  const { title, text, choices } = wordsOf(prompt, agent);
  return (
    <View accessibilityRole="alert" style={styles.bottom}>
      <Column gap={12} padding={PHONE_PAD} background={palette.bg} border={{ top: side(palette.border) }}>
        <Text size="md" fontWeight="semibold">{title}</Text>
        <Text size="xs" color="secondary">{text}</Text>
        {choices.map(([label, choice], i) => <Button key={choice} block size="md" color={i === 0 ? 'primary' : 'secondary'} label={label} onPress={() => { onChoose(choice); }} />)}
      </Column>
    </View>
  );
}
