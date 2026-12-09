import { type ReactNode, useState } from 'react';
import type { OrgConnector } from '@metro-labs/client/api/org-connectors';
import { StateBlock } from '../ui/StateBlock.js';
import { useConnect } from './ConnectButton.js';
import { KeyModal } from './ConnectorAccount.js';

const KEPT = 'Saved rules are kept.';

function ReplaceKey({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  const [open, setOpen] = useState(false);
  const text = admin ? `Replace the key to see its tools. ${KEPT}` : `An admin of the organization can replace the key. ${KEPT}`;
  return (
    <>
      <StateBlock icon="key" title={`${connector.name} refused the key`} text={text} action={admin ? { label: 'Replace the key', primary: true, onPress: () => { setOpen(true); } } : undefined} />
      {open ? <KeyModal connector={connector} onClose={() => { setOpen(false); }} /> : null}
    </>
  );
}

function Connect({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  const connect = useConnect(connector);
  const text = admin ? `Sign in to see its tools and choose what agents may do with them. ${KEPT}` : `An admin of the organization can connect it. ${KEPT}`;
  return <StateBlock icon="plug" title={`Connect ${connector.name}`} text={text} action={admin ? { label: 'Connect', primary: true, busy: connect.busy, onPress: connect.start } : undefined} />;
}

export function ToolsSignIn({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  return connector.auth === 'header' ? <ReplaceKey connector={connector} admin={admin} /> : <Connect connector={connector} admin={admin} />;
}
