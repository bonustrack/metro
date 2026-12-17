import { type ReactNode } from 'react';
import { Pressable } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { queryError, useOrganizationQuery } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';

const PENDING_NAMES = [128, 96, 112] as const;

export const togglePicked = (picked: ReadonlySet<string>, id: string): Set<string> => {
  const next = new Set(picked);
  if (!next.delete(id)) next.add(id);
  return next;
};

function MemberList({ children }: { children: ReactNode }): ReactNode {
  return <Column gap={2}>{children}</Column>;
}

function MemberLine({ face, name, mark }: { face: ReactNode; name: ReactNode; mark: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={12} padding={{ x: 12, y: 8 }} radius={10}>
      {face}
      {name}
      <Column weight={1} />
      {mark}
    </Row>
  );
}

function MembersSkeleton(): ReactNode {
  return (
    <Skeleton>
      <MemberList>
        {PENDING_NAMES.map((width) => (
          <MemberLine key={width} face={<SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />} name={<SkeletonText size="md" width={width} />}
            mark={<SkeletonBlock width={ICON_SIZE.md} height={ICON_SIZE.md} radius={ICON_SIZE.md / 2} />} />
        ))}
      </MemberList>
    </Skeleton>
  );
}

interface PickerProps {
  owner: string;
  picked: ReadonlySet<string>;
  toggle: (id: string) => void;
  trailing?: (id: string) => ReactNode;
}

export function PeoplePicker({ owner, picked, toggle, trailing }: PickerProps): ReactNode {
  const palette = useKitPalette();
  const { data, error, refetch } = useOrganizationQuery();
  if (error !== null) return <ErrorState title="Could not read the members" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} />;
  if (data === undefined) return <MembersSkeleton />;
  const others = data.members.filter((m) => m.userId !== owner);
  if (others.length === 0) return <Text size="sm" color="secondary">Nobody else is in this organization yet.</Text>;
  return (
    <MemberList>
      {others.map((member) => {
        const on = picked.has(member.userId);
        return (
          <Row key={member.userId} align="center" gap={4}>
            <Column weight={1} minWidth={0}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => { toggle(member.userId); }}>
                <MemberLine face={<AgentAvatar seed={member.userId} src={member.picture} size={AVATAR_SIZE.row} />} name={<Text size="md" numberOfLines={1} style={SHRINK}>{member.name ?? member.email ?? 'A member'}</Text>}
                  mark={<Icon name={on ? 'checkCircle' : 'plus'} size={ICON_SIZE.md} color={on ? palette.link : palette.sub} />} />
              </Pressable>
            </Column>
            {on ? trailing?.(member.userId) : null}
          </Row>
        );
      })}
    </MemberList>
  );
}
