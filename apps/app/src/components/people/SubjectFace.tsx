import { type ReactNode } from 'react';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { Member } from '@metro-labs/client/api/organization';
import { AgentAvatar } from '../AgentAvatar.js';
import { Icon } from '../Icon.js';
import { SkeletonBlock } from '../ui/Skeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import type { SubjectKind } from '../../lib/people.js';

export function RoleMark({ everyone = false }: { everyone?: boolean }): ReactNode {
  const palette = useKitPalette();
  return <Icon name={everyone ? 'officeBuilding' : 'users'} size={AVATAR_SIZE.row} color={palette.sub} />;
}

export const MemberFace = ({ member }: { member: Member }): ReactNode => <AgentAvatar seed={member.userId} src={member.picture} size={AVATAR_SIZE.row} />;

export const FaceSkeleton = (): ReactNode => <SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />;

export function SubjectFace({ kind, id, member }: { kind: SubjectKind; id: string; member: Member | null }): ReactNode {
  if (kind !== 'member') return <RoleMark everyone={kind === 'everyone'} />;
  return member === null ? <AgentAvatar seed={id} size={AVATAR_SIZE.row} /> : <MemberFace member={member} />;
}
