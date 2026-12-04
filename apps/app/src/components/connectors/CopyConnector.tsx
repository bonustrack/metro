import { type ReactNode, useRef, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import type { OrganizationRow } from '@metro-labs/client/api/auth';
import { connectorCopyNameError, copyOrgConnector, type CopiedOrgConnector, type OrgConnector } from '@metro-labs/client/api/org-connectors';
import { CopyDestination, useCopyDestination } from '../CopyDestination.js';
import { FormField } from '../FormField.js';
import { Modal, ModalText } from '../Modal.js';
import { Actions } from '../ui/Actions.js';
import { Item } from '../ui/Item.js';
import { copiedConnectorHash } from '../../lib/connector-copy.js';
import { copyOrganizationName } from '../../lib/organization-copy.js';
import { queryError } from '../../lib/queries.js';

const SHARING_NOTE = 'Copying shares saved private URLs, API keys and Bearer/header credentials with the destination, giving it access to the same upstream account; OAuth needs a new sign-in and agents are not copied.';

interface CopySuccess {
  result: CopiedOrgConnector;
  destination: OrganizationRow;
}

function Success({ success, onClose }: { success: CopySuccess; onClose: () => void }): ReactNode {
  return (
    <Column gap={20}>
      <ModalText>{`${success.result.connector.name} was copied to ${copyOrganizationName(success.destination)}.`}</ModalText>
      <Text size="xs" color="secondary">You are still in the source organization; tool rules were kept, but agents, their overrides and activity history were not copied.</Text>
      {success.result.connector.auth === 'oauth' ? <Text size="xs" color="secondary">Sign in to the copied connector in the destination before using its tools.</Text> : null}
      <Item title="Open in destination" href={copiedConnectorHash(success.result, success.destination)} />
      <Actions cancel={{ label: 'Done', onPress: onClose }} />
    </Column>
  );
}

export function CopyConnectorModal({ connector, onClose }: { connector: OrgConnector; onClose: () => void }): ReactNode {
  const destination = useCopyDestination();
  const { organizations, target } = destination;
  const [name, setName] = useState(connector.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<CopySuccess | null>(null);
  const state = useRef<'ready' | 'pending' | 'done'>('ready');
  const nameError = connectorCopyNameError(name);
  const ready = organizations.data !== undefined && organizations.error === null && target !== undefined && nameError === null;
  const close = (): void => { if (state.current !== 'pending') onClose(); };
  const submit = (): void => {
    if (state.current !== 'ready' || !ready || target === undefined) return;
    state.current = 'pending';
    setBusy(true);
    setError(null);
    copyOrgConnector(connector.id, { organization: target.id, name: name.trim(), shareCredentials: true })
      .then((result) => { state.current = 'done'; setSuccess({ result, destination: target }); })
      .catch((err: unknown) => { state.current = 'ready'; setError(queryError(err, 'Could not copy the connector.')); })
      .finally(() => { setBusy(false); });
  };
  return (
    <Modal title={success === null ? 'Copy connector' : 'Connector copied'} open onClose={close} dismissable={!busy}>
      {success === null ? (
        <Column gap={20}>
          <ModalText>{SHARING_NOTE}</ModalText>
          <CopyDestination state={destination} busy={busy} empty="You need to be an admin of another organization to copy this connector." />
          <FormField label="Connector name" name="copy-connector-name" value={name} disabled={busy} onChangeText={setName} onSubmit={submit} />
          <Actions error={error ?? nameError} cancel={{ onPress: close, disabled: busy }} main={{ label: 'Copy', busy, disabled: !ready, onPress: submit }} />
        </Column>
      ) : <Success success={success} onClose={close} />}
    </Modal>
  );
}

export function CopyConnectorRow({ connector }: { connector: OrgConnector }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Item title="Copy to another organization..." subtitle="Create a separate connector and share its saved access." onPress={() => { setOpen(true); }} />
      {open ? <CopyConnectorModal connector={connector} onClose={() => { setOpen(false); }} /> : null}
    </>
  );
}
