import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { IconCheckmark1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconCheckmark1';
import { IconSquareBehindSquare1 } from '@central-icons-react-native/round-outlined-radius-1-stroke-2/IconSquareBehindSquare1';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Glyph } from '@stage-labs/kit/react-native/glyph';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { activeAccount } from '@metro-labs/client/auth/account';
import { Dropdown } from '../Dropdown.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { SkeletonBlock, SkeletonText, type SkeletonWidth } from '../ui/Skeleton.js';
import { side } from '../ui/edges.js';
import { copyText } from '../../lib/clipboard.js';
import { useIsNarrow } from '../../lib/media.js';
import { openExternal } from '../../lib/open.js';
import type { Tone } from '../../lib/tone.js';

const COPY_ICON = 18;
const PICK_WIDTH = 113;
const PICK_HEIGHT = 32;
const styles = StyleSheet.create({ copy: { padding: 4, marginRight: -4 } });

function CopyButton({ value, label }: { value: string; label: string }): ReactNode {
  const palette = useKitPalette();
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    copyText(value)
      .then(setCopied)
      .catch(() => undefined);
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={copied ? `${label} copied` : `Copy ${label}`} hitSlop={6} onPress={copy} style={styles.copy}>
      <Glyph icon={copied ? IconCheckmark1 : IconSquareBehindSquare1} size={COPY_ICON} color={palette.sub} />
    </Pressable>
  );
}

interface FactProps {
  label: string;
  value: string;
  tone?: Tone;
  copy?: boolean;
  url?: string;
}

const LONG = 24;

export function Fact({ label, value, tone, copy = false, url }: FactProps): ReactNode {
  const stacked = useIsNarrow() && value.length > LONG;
  const open = url === undefined ? undefined : (): void => { openExternal(url); };
  const trailing = copy ? <CopyButton value={value} label={label} /> : undefined;
  const chevron = open !== undefined && !copy;
  if (stacked) return <Item title={label} subtitle={value} subtitleTone={tone} onPress={open} trailing={trailing} chevron={chevron} />;
  return <Item title={label} value={value} valueTone={tone} onPress={open} trailing={trailing} chevron={chevron} />;
}

export function FactSkeleton({ label, value, long = false, link = false }: { label: string; value: SkeletonWidth; long?: boolean; link?: boolean }): ReactNode {
  const stacked = useIsNarrow() && long;
  if (stacked) return <Item title={label} subtitlePending chevron={link} />;
  return <Item title={label} trailing={<SkeletonText size="md" width={value} />} chevron={link} />;
}

export function Block({ children, gap = 12 }: { children: ReactNode; gap?: number }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column gap={gap} padding={{ y: 16 }} border={{ bottom: side(palette.border) }}>
      {children}
    </Column>
  );
}

export function NoteRow({ text, danger = false }: { text: string; danger?: boolean }): ReactNode {
  return (
    <Block>
      <Text size="xs" color={danger ? 'danger' : 'secondary'}>
        {text}
      </Text>
    </Block>
  );
}

interface ControlProps {
  title: string;
  note?: string;
  noteTone?: Tone;
  error?: string | null;
  inline?: boolean;
  children?: ReactNode;
}

function ControlText({ title, text, danger, tone }: { title: string; text: string | undefined; danger: boolean; tone: Tone }): ReactNode {
  return (
    <>
      <Text size="md">{title}</Text>
      {text === undefined ? null : (
        <Text size="xs" color={danger ? 'danger' : tone}>
          {text}
        </Text>
      )}
    </>
  );
}

export function Control({ title, note, noteTone = 'secondary', error = null, inline = false, children }: ControlProps): ReactNode {
  return (
    <ControlFrame text={<ControlText title={title} text={error ?? note} danger={error !== null} tone={noteTone} />} inline={inline}>
      {children}
    </ControlFrame>
  );
}

interface PickControlProps<T> {
  title: string;
  note: string;
  label: string;
  options: readonly T[];
  text: (option: T) => string;
  onPick: (option: T) => void;
}

export function PickControl<T>({ title, note, label, options, text, onPick }: PickControlProps<T>): ReactNode {
  return (
    <Control title={title} note={note}>
      <Dropdown
        label={label}
        button={{ label: 'Choose a size', color: 'secondary', size: 'sm' }}
        items={options.map((option) => ({
          label: text(option),
          onSelect: () => {
            onPick(option);
          },
        }))}
      />
    </Control>
  );
}

export function PickSkeleton({ title, note, member }: { title: string; note: string; member: string }): ReactNode {
  if (activeAccount()?.role !== 'admin') return <Control title={title} note={member} />;
  return (
    <Control title={title} note={note}>
      <SkeletonBlock width={PICK_WIDTH} height={PICK_HEIGHT} radius={PICK_HEIGHT / 2} />
    </Control>
  );
}

export function GroupNote({ label, text }: { label: string; text: string }): ReactNode {
  return (
    <Group label={label}>
      <NoteRow text={text} />
    </Group>
  );
}

export function ControlSkeleton({ title, note, children }: { title: string; note: SkeletonWidth | readonly SkeletonWidth[]; children?: ReactNode }): ReactNode {
  const text = (
    <>
      <ControlText title={title} text={undefined} danger={false} tone="secondary" />
      <SkeletonText size="xs" width={note} />
    </>
  );
  return (
    <ControlFrame text={text} inline={false}>
      {children}
    </ControlFrame>
  );
}

function ControlFrame({ text, inline, children }: { text: ReactNode; inline: boolean; children?: ReactNode }): ReactNode {
  const palette = useKitPalette();
  const narrow = useIsNarrow() && !inline;
  const controls = children === undefined || children === null ? null : <Row gap={8} align="center" wrap>{children}</Row>;
  const line = { bottom: side(palette.border) };
  if (narrow)
    return (
      <Column gap={12} padding={{ y: 14 }} minHeight={60} border={line}>
        <Column gap={2}>{text}</Column>
        {controls}
      </Column>
    );
  return (
    <Row align="center" gap={16} padding={{ y: 14 }} minHeight={60} border={line}>
      <Column weight={1} minWidth={0} gap={2}>
        {text}
      </Column>
      {controls}
    </Row>
  );
}
