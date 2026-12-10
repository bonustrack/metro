import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { boxesOf, type BoxServer } from '@metro-labs/client/api/servers';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { Group, Groups } from '../ui/Group.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { AdvancedGroup } from './AdvancedGroup.js';
import { DangerGroup } from './DangerGroup.js';
import { ModelGroup, ModelGroupSkeleton } from './ModelGroup.js';
import { ProfileGroup } from './ProfileGroup.js';
import { ServerGroup } from './ServerGroup.js';
import { TechnicalGroup } from './TechnicalGroup.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';
import { useTechnicalDetails } from '../../lib/technical.js';
import { useDocumentTitle } from '../../lib/title.js';

const NAME_GAP = 10;
const SWITCH = { width: 44, height: 26 } as const;
const CHECK_BUTTON = { width: 142, height: 32 } as const;
const PENDING = { name: 36, pause: 117, pauseNote: 126, health: 59, version: 99 } as const;
const AWS_ROWS = [
  { title: 30, subtitle: 67, value: 98, chevron: true },
  { title: 53, subtitle: 20, value: 122, chevron: true },
  { title: 45, subtitle: 81, value: 46, chevron: false },
] as const;

const styles = StyleSheet.create({ button: { alignSelf: 'flex-start' } });

export function useCurrentServer(): { server: BoxServer | undefined; error: Error | null; retry: () => void } {
  const servers = useServersQuery();
  const here = currentServer();
  return {
    server: boxesOf(servers.data ?? []).find((s) => s.id === here?.id),
    error: servers.error,
    retry: () => {
      servers.refetch().catch(() => undefined);
    },
  };
}

function NameSkeleton(): ReactNode {
  return (
    <Row align="center" gap={NAME_GAP} style={SHRINK}>
      <SkeletonBlock width={AVATAR_SIZE.row} height={AVATAR_SIZE.row} radius={AVATAR_SIZE.row / 2} />
      <SkeletonText size="md" width={PENDING.name} />
    </Row>
  );
}

function ProfileSkeleton(): ReactNode {
  return (
    <Group label="Profile">
      <Item title="Name, picture and web address" trailing={<NameSkeleton />} chevron />
      <ItemSkeleton title={PENDING.pause} subtitle={PENDING.pauseNote} trailing={<SkeletonBlock width={SWITCH.width} height={SWITCH.height} radius={SWITCH.height / 2} />} />
    </Group>
  );
}

function VersionSkeleton(): ReactNode {
  return (
    <>
      <SkeletonText size="md" width={PENDING.version} />
      <View style={styles.button}>
        <SkeletonBlock width={CHECK_BUTTON.width} height={CHECK_BUTTON.height} radius={CHECK_BUTTON.height / 2} />
      </View>
    </>
  );
}

function ServerSkeleton(): ReactNode {
  return (
    <Group label="Server">
      <Item title="Health" subtitlePending trailing={<SkeletonText size="md" width={PENDING.health} />} chevron />
      {AWS_ROWS.map((row) => <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} value={row.value} chevron={row.chevron} />)}
      <Item title="Metro version" subtitlePending trailing={<VersionSkeleton />} />
      <Item title="Restart" subtitle="Back in about a minute" chevron />
      <Item title="Stop" subtitle="Off until you start it" chevron />
    </Group>
  );
}

function SettingsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Groups>
        <ModelGroupSkeleton />
        <ProfileSkeleton />
        <ServerSkeleton />
      </Groups>
    </Skeleton>
  );
}

export function AgentSettings({ project }: { project: string }): ReactNode {
  const { server, error, retry } = useCurrentServer();
  const technical = useTechnicalDetails();
  useDocumentTitle('Settings');
  if (server === undefined) {
    if (error === null) return <SettingsSkeleton />;
    return <ErrorState title="Settings did not load" text={queryError(error, 'Could not read this agent.')} onRetry={retry} />;
  }
  return (
    <Groups>
      <ModelGroup project={project} />
      <ProfileGroup server={server} />
      <ServerGroup server={server} project={project} />
      {technical ? <TechnicalGroup server={server} /> : null}
      <AdvancedGroup server={server} project={project} />
      <DangerGroup server={server} />
    </Groups>
  );
}
