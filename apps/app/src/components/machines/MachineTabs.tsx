import { type ReactNode } from 'react';
import { serverLabel, type BoxServer } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { AgentFace } from '../connectors/AgentFace.js';
import { DeleteServerSection } from '../DeleteServer.js';
import { Files } from '../Files.js';
import { MachineDown } from '../Offline.js';
import { People } from '../people/People.js';
import { RunnerLoginGroup } from './RunnerLogin.js';
import { StoppedNotice } from '../StoppedNotice.js';
import { PowerRows } from '../settings/Power.js';
import { MachineDetails, MachineFacts, MachineHealth } from '../settings/ServerDetails.js';
import { VersionRow } from '../settings/VersionRow.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { StateBlock } from '../ui/StateBlock.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { machineName } from '../../lib/machines.js';
import { openTerminal } from '../../lib/open-terminal.js';
import { useMachineQuery, useServerStatus } from '../../lib/queries.js';

const ADMINS_FILES = 'Only an admin of the organization can browse the files of a machine.';
const ADMINS_ACCESS = 'Only an admin of the organization sets who can see a machine.';
const ADMINS_SETTINGS = 'Only an admin of the organization can change the settings of a machine.';

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

function AgentGroup({ server }: { server: BoxServer }): ReactNode {
  return (
    <Group label="Agent">
      <Item title={serverLabel(server)} subtitle="The agent that runs on this machine" leading={<AgentFace server={server} dot={null} size={AVATAR_SIZE.row} />} href={routeHash({ kind: 'home', project: server.id })} />
    </Group>
  );
}

function MetroGroup({ server }: { server: BoxServer }): ReactNode {
  const name = serverLabel(server);
  return (
    <Group label="Metro">
      <VersionRow />
      {isAdmin() ? <PowerRows name={name} /> : null}
      {isAdmin() ? <Item title="Terminal" subtitle={`A shell on the machine, as ${name}`} onPress={() => { openTerminal(server.id); }} /> : null}
    </Group>
  );
}

function Live({ server }: { server: BoxServer }): ReactNode {
  const machine = useMachineQuery();
  return (
    <>
      <MetroGroup server={server} />
      <MachineFacts machine={machine.data} error={machine.error} retry={machine.refetch} />
      <MachineDetails machine={machine.data} server={server} />
    </>
  );
}

function Down({ server, stopped, onRetry }: { server: BoxServer; stopped: boolean; onRetry: () => void }): ReactNode {
  return stopped ? <StoppedNotice onStarted={onRetry} /> : <MachineDown server={server} onRetry={onRetry} />;
}

export function MachineOverview({ server }: { server: BoxServer }): ReactNode {
  const status = useServerStatus(server.host);
  const state = status.data?.state;
  const retry = (): void => {
    status.refetch().catch(() => undefined);
  };
  return (
    <>
      <MachineHealth server={server} />
      <AgentGroup server={server} />
      {state === undefined || state === 'live' ? <Live server={server} /> : <Down server={server} stopped={state === 'stopped'} onRetry={retry} />}
    </>
  );
}

export function MachineFiles({ server, path }: { server: BoxServer; path: string }): ReactNode {
  if (!isAdmin()) return <StateBlock icon="folder" title="Files are for admins" text={ADMINS_FILES} />;
  return <Files machine={server.id} path={path} />;
}

export function MachineAccess({ server }: { server: BoxServer }): ReactNode {
  if (!isAdmin()) return <StateBlock icon="users" title="Access is set by admins" text={ADMINS_ACCESS} />;
  return <People item={{ kind: 'machine', id: server.id }} name={machineName(server)} label="Who can see this machine" />;
}

export function MachineSettings({ server }: { server: BoxServer }): ReactNode {
  if (!isAdmin()) return <StateBlock icon="server" title="Settings are for admins" text={ADMINS_SETTINGS} />;
  return (
    <>
      <RunnerLoginGroup server={server} />
      <DeleteServerSection server={server} />
    </>
  );
}
