import { type ReactNode, useLayoutEffect, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Tabs } from '@stage-labs/kit/react-native/tabs';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { BoxServer } from '@metro-labs/client/api/servers';
import { setCurrentServer } from '@metro-labs/client/auth/daemon';
import type { MachineTab } from '@metro-labs/client/selection';
import { ServerResources } from '../ServerResources.js';
import { MachineHealthSkeleton } from '../settings/ServerDetails.js';
import { useLaunchLog } from '../LaunchLogPage.js';
import { NotShared } from '../people/NotShared.js';
import { useSectionCrumbs } from '../shell/section-crumbs.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups } from '../ui/Group.js';
import { EditableTitleSkeleton } from '../ui/EditableTitle.js';
import { PageHeader } from '../ui/PageHeader.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { side } from '../ui/edges.js';
import { MachineAccess, MachineFiles, MachineOverview, MachineSettings } from './MachineTabs.js';
import { machineAt, machineIn, machineName, machineState, usedBy } from '../../lib/machines.js';
import { go } from '../../lib/nav.js';
import { optionTabs } from '../../lib/option-tabs.js';
import { queryError, useServerStatus, useServersQuery } from '../../lib/queries.js';
import { routeHash } from '@metro-labs/client/route';
import { useDocumentTitle } from '../../lib/title.js';

type TabId = 'overview' | Exclude<MachineTab, 'launch-log'>;

const TABS: { value: TabId; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'insights', label: 'Insights' },
  { value: 'files', label: 'Files' },
  { value: 'access', label: 'Access' },
  { value: 'settings', label: 'Settings' },
];

const NAME_PENDING = 120;
const STATE_PENDING = 150;

interface PageProps {
  id: string;
  tab?: MachineTab;
  path?: string;
}

function useCurrentMachine(server: BoxServer | undefined): boolean {
  const [ready, setReady] = useState<string | null>(null);
  useLayoutEffect(() => {
    setCurrentServer(server === undefined ? null : { id: server.id, host: server.host });
    setReady(server?.id ?? null);
    return () => {
      setCurrentServer(null);
    };
  }, [server?.id, server?.host]);
  return server !== undefined && ready === server.id;
}

function MachineTabBar({ id, tab }: { id: string; tab: TabId }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column border={{ bottom: side(palette.border) }}>
      <Row>
        <Tabs
          variant="underline"
          {...optionTabs(TABS, tab, (next) => {
            go(machineAt(id, next === 'overview' ? undefined : next));
          })}
        />
      </Row>
    </Column>
  );
}

function useSubtitle(server: BoxServer): ReactNode {
  const state = machineState(useServerStatus(server.host).data?.state);
  return state === null ? <SkeletonText size="xs" width={STATE_PENDING} /> : `${state.text} · ${usedBy(server)}`;
}

function Tabbed({ server, tab, path }: { server: BoxServer; tab: TabId; path: string }): ReactNode {
  const crumbs = useSectionCrumbs('machines', machineName(server));
  const subtitle = useSubtitle(server);
  return (
    <Groups>
      <PageHeader crumbs={crumbs} title={machineName(server)} subtitle={subtitle} tabs={<MachineTabBar id={server.id} tab={tab} />} />
      {tab === 'overview' ? <MachineOverview server={server} /> : null}
      {tab === 'insights' ? <ServerResources server={server} /> : null}
      {tab === 'files' ? <MachineFiles server={server} path={path} /> : null}
      {tab === 'access' ? <MachineAccess server={server} /> : null}
      {tab === 'settings' ? <MachineSettings server={server} /> : null}
    </Groups>
  );
}

function LaunchLog({ server }: { server: BoxServer }): ReactNode {
  const log = useLaunchLog(server);
  const name = machineName(server);
  const crumbs = useSectionCrumbs('machines', name);
  const trail = crumbs === undefined ? undefined : [...crumbs.slice(0, 1), { label: name, href: routeHash(machineAt(server.id, 'settings')) }, { label: 'Launch log' }];
  return (
    <Groups>
      <PageHeader crumbs={trail} title="Launch log" subtitle={log.subtitle} action={log.action} />
      {log.body}
    </Groups>
  );
}

function Known({ server, tab, path }: { server: BoxServer; tab: MachineTab | undefined; path: string }): ReactNode {
  const ready = useCurrentMachine(server);
  useDocumentTitle(tab === 'launch-log' ? 'Launch log' : machineName(server));
  if (!ready) return <PageSkeleton id={server.id} tab={tab} />;
  if (tab === 'launch-log') return <LaunchLog server={server} />;
  return <Tabbed server={server} tab={tab ?? 'overview'} path={path} />;
}

function PageSkeleton({ id, tab }: { id: string; tab: MachineTab | undefined }): ReactNode {
  const crumbs = useSectionCrumbs('machines', '');
  const bar = tab === 'launch-log' ? undefined : <MachineTabBar id={id} tab={tab ?? 'overview'} />;
  return (
    <Groups>
      <PageHeader crumbs={crumbs?.slice(0, 1)} title={<EditableTitleSkeleton width={NAME_PENDING} />} subtitle={<SkeletonText size="xs" width={STATE_PENDING} />} tabs={bar} />
      {tab === undefined ? <MachineHealthSkeleton /> : <RowsSkeleton rows={3} title={90} subtitle={170} value={60} />}
    </Groups>
  );
}

function Missing(): ReactNode {
  return <StateBlock icon="server" title="This machine is gone" text="It is not in this organization any more." action={{ label: 'Back to Machines', onPress: () => { go({ kind: 'machines' }); } }} />;
}

export function MachinePage({ id, tab, path = '' }: PageProps): ReactNode {
  const { data, error, refetch } = useServersQuery();
  if (data === undefined && error !== null) return <ErrorState title="Could not load this machine" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data === undefined) return <PageSkeleton id={id} tab={tab} />;
  const server = machineIn(data, id);
  if (server === undefined) return <Missing />;
  if (!server.machine) return <NotShared icon="server" />;
  return <Known key={server.id} server={server} tab={tab} path={path} />;
}

