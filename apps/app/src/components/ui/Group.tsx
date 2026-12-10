import { createContext, useContext, type ReactNode } from 'react';
import { View } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { SkeletonText, type SkeletonWidth } from './Skeleton.js';
import { READABLE_WIDTH } from './sizes.js';
import { useIsNarrow } from '../../lib/media.js';

const GAP_WIDE = 40;
const GAP_NARROW = 36;

const CLIP = { overflow: 'hidden' } as const;
const TUCK = { marginBottom: -1 } as const;

export function Rows({ children }: { children: ReactNode }): ReactNode {
  return (
    <View style={CLIP}>
      <View style={TUCK}>{children}</View>
    </View>
  );
}

export function Groups({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={useIsNarrow() ? GAP_NARROW : GAP_WIDE}>{children}</Column>;
}

interface GroupProps {
  label?: string;
  note?: ReactNode;
  action?: ReactNode;
  error?: string | null;
  wide?: boolean;
  children: ReactNode;
}

function Line({ text, role }: { text: ReactNode; role: 'secondary' | 'danger' }): ReactNode {
  if (text === undefined || text === null) return null;
  return (
    <Column margin={{ top: 6 }}>
      {typeof text === 'string' ? (
        <Text size="xs" color={role}>
          {text}
        </Text>
      ) : (
        text
      )}
    </Column>
  );
}

function TitleRow({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row align="center" justify="spaceBetween" gap={12} minHeight={32}>
      {children}
    </Row>
  );
}

export function GroupTitle({ label, action }: { label?: string | undefined; action?: ReactNode }): ReactNode {
  if (label === undefined && action === undefined) return null;
  return (
    <TitleRow>
      <Text size="xs" color="secondary" numberOfLines={1}>
        {label ?? ''}
      </Text>
      {action}
    </TitleRow>
  );
}

export const WidePage = createContext(false);

function GroupColumn({ wide, children }: { wide: boolean; children: ReactNode }): ReactNode {
  const full = useContext(WidePage) || wide;
  return (
    <Column width="100%" maxWidth={full ? undefined : READABLE_WIDTH}>
      {children}
    </Column>
  );
}

export function Group({ label, note, action, error, wide = false, children }: GroupProps): ReactNode {
  return (
    <GroupColumn wide={wide}>
      <GroupTitle label={label} action={action} />
      <Rows>{children}</Rows>
      <Line text={note} role="secondary" />
      <Line text={error} role="danger" />
    </GroupColumn>
  );
}

export function GroupSkeleton({ label, note, wide = false, children }: { label: SkeletonWidth; note?: ReactNode; wide?: boolean; children: ReactNode }): ReactNode {
  return (
    <GroupColumn wide={wide}>
      <TitleRow>
        <SkeletonText size="xs" width={label} />
      </TitleRow>
      <Rows>{children}</Rows>
      <Line text={note} role="secondary" />
    </GroupColumn>
  );
}
