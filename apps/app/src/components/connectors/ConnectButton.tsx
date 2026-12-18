import { type ReactNode, useState } from 'react';
import { Linking } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { signInOrgConnector, signOutOrgConnector, type OrgConnector } from '@metro-labs/client/api/org-connectors';
import { ConfirmModal } from '../ConfirmModal.js';
import { inNewTab } from '../sign-in-tab.js';
import { logError } from '../../lib/log.js';
import { refreshOrgConnectors } from '../../lib/org-connector-queries.js';
import { useAction } from '../../lib/use-action.js';

function Disconnect({ connector }: { connector: OrgConnector }): ReactNode {
  const client = useQueryClient();
  const [hover, setHover] = useState(false);
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useAction();
  const confirm = (): void => {
    run(() => signOutOrgConnector(connector.id).then(() => refreshOrgConnectors(client)).then(() => { setAsking(false); }), 'Could not disconnect.');
  };
  return (
    <>
      <Button color={hover ? 'danger' : 'secondary'} label={hover ? 'Disconnect' : 'Connected'} onHoverIn={() => { setHover(true); }} onHoverOut={() => { setHover(false); }} onPress={() => { setAsking(true); }} />
      <ConfirmModal
        open={asking}
        title={`Disconnect ${connector.name}?`}
        lines={[`Metro forgets this sign-in, and every agent loses its ${connector.name} tools until someone connects it again.`]}
        confirmLabel="Disconnect"
        danger={false}
        busy={busy}
        error={error}
        onClose={() => { setAsking(false); }}
        onConfirm={confirm}
      />
    </>
  );
}

export function useConnect(connector: OrgConnector): { busy: boolean; start: () => void } {
  const [busy, setBusy] = useState(false);
  const start = (): void => {
    if (busy) return;
    setBusy(true);
    inNewTab(() => signInOrgConnector(connector.id), (url) => url, (url) => { Linking.openURL(url).catch(logError('connect')); })
      .catch(logError('connect'))
      .finally(() => { setBusy(false); });
  };
  return { busy, start };
}

function Connect({ connector }: { connector: OrgConnector }): ReactNode {
  const connect = useConnect(connector);
  return <Button variant="primary" label="Connect" loading={connect.busy} disabled={connect.busy} onPress={connect.start} />;
}

export function ConnectButton({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  if (!admin || connector.auth !== 'oauth') return null;
  return connector.signIn === 'connected' ? <Disconnect connector={connector} /> : <Connect connector={connector} />;
}
