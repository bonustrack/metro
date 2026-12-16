import { type ReactNode } from 'react';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { type MenuItem } from '../Dropdown.js';
import { KebabMenu } from '../KebabMenu.js';
import { RemoveDialog, useRemoveFromList } from '../settings/DangerGroup.js';
import { usePausing } from '../settings/ProfileGroup.js';
import { machineAt } from '../../lib/machines.js';
import { go } from '../../lib/nav.js';
import { useStationsQuery } from '../../lib/queries.js';

const machineItem = (server: Server): MenuItem[] =>
  server.kind === 'box' && server.machine ? [{ label: 'Machine', icon: 'server', onSelect: () => { go(machineAt(server.id)); } }] : [];

export function AgentMenu({ server }: { server: Server }): ReactNode {
  const pausing = usePausing();
  const removing = useRemoveFromList(server);
  const exportable = useStationsQuery().data?.agent !== undefined;
  const admin = activeAccount()?.role === 'admin';
  const name = serverLabel(server);
  const items: MenuItem[] = [
    ...(pausing.shown && admin ? [{ label: pausing.paused ? 'Resume messages' : 'Pause messages', icon: pausing.paused ? ('play' as const) : ('pause' as const), onSelect: () => { pausing.toggle(!pausing.paused); } }] : []),
    ...machineItem(server),
    ...(exportable ? [{ label: 'Backup', icon: 'folder' as const, onSelect: () => { go({ kind: 'backup', project: server.id }); } }] : []),
    { label: 'Remove from Metro', icon: 'trash', danger: true, onSelect: removing.show },
  ];
  return (
    <>
      <KebabMenu items={items} label={`Actions for ${name}`} />
      <RemoveDialog server={server} confirming={removing} />
    </>
  );
}
