import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { deleteOrgConnector, renameOrgConnector, type OrgConnector } from '@metro-labs/client/api/org-connectors';
import { whenLabel } from '@metro-labs/client/api/when';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { NameModal } from '../NameModal.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton, SkeletonBlock, SkeletonText } from '../ui/Skeleton.js';
import { ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import { ConnectorFacts, KeyModal, SignInModal } from './ConnectorAccount.js';
import { CopyConnectorRow } from './CopyConnector.js';
import { copyText } from '../../lib/clipboard.js';
import { logError } from '../../lib/log.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { refreshOrgConnectors } from '../../lib/org-connector-queries.js';
import { useTechnicalDetails } from '../../lib/technical.js';

type Open = 'sign-in' | 'key' | 'rename' | null;

const ADDRESS = 'Address';
const ADDRESS_HINT = 'Where the tools come from';
const SIGN_IN = 'Sign-in';
const NAME = 'Name';
const NAME_HINT = 'What agents and people see';
const MEMBER_NOTE = 'Only an admin of the organization can change this connector.';
const URL_PENDING = 220;
const STATE_PENDING = 72;
const STATE_TEXT_PENDING = 400;
const STATE_TEXT_WRAP_PENDING = ['100%', '56%'] as const;
const NAME_PENDING = 76;
const BUTTON_HEIGHT = 40;
const BUTTON_PAD = 16;
const BUTTON_BORDER = 1;
const BUTTON_SELF = { alignSelf: 'flex-start' } as const;
const BUTTON_FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

interface SignIn {
  title: string;
  subtitle: string;
  bad: boolean;
  action: string | null;
  open: Open;
}

function signInOf(connector: OrgConnector): SignIn {
  if (connector.auth === 'oauth') {
    const checked = connector.verifiedAt === null ? '' : ` Checked ${whenLabel(connector.verifiedAt)}.`;
    if (connector.signIn === 'connected') return { title: 'Signed in', subtitle: `One account for the whole organization. Every agent uses it.${checked}`, bad: false, action: 'Sign in again', open: 'sign-in' };
    return { title: 'Signed out', subtitle: 'Agents cannot use it until someone signs in.', bad: true, action: 'Sign in', open: 'sign-in' };
  }
  if (connector.auth === 'header') return { title: 'Key saved', subtitle: `Sent in the ${connector.header ?? 'Authorization'} header. Every agent uses it.`, bad: false, action: 'Replace the key', open: 'key' };
  return { title: 'No sign-in', subtitle: 'This server answers without an account.', bad: false, action: null, open: null };
}

export function ButtonSkeleton({ label }: { label: string }): ReactNode {
  return (
    <Row height={BUTTON_HEIGHT} padding={{ x: BUTTON_PAD + BUTTON_BORDER }} align="center" justify="center" style={BUTTON_SELF}>
      <Column style={BUTTON_FILL}>
        <SkeletonBlock width="100%" height={BUTTON_HEIGHT} radius={BUTTON_HEIGHT / 2} />
      </Column>
      <Text size="sm" color="transparent" numberOfLines={1} aria-hidden selectable={false}>
        {label}
      </Text>
    </Row>
  );
}

function RoundSkeleton(): ReactNode {
  return <SkeletonBlock width={ROUND_BUTTON_SIZE} height={ROUND_BUTTON_SIZE} radius={ROUND_BUTTON_SIZE / 2} />;
}

function CopyAddress({ url }: { url: string }): ReactNode {
  const [copied, setCopied] = useState(false);
  const copy = (): void => { copyText(url).then(setCopied).catch(logError('copy-connector-url')); };
  return <RoundButton label={copied ? 'Copied' : 'Copy the address'} icon={copied ? 'check' : 'copy'} ghost onPress={copy} />;
}

function AddressGroup({ url, copy }: { url: string; copy: ReactNode }): ReactNode {
  return (
    <Group label={ADDRESS}>
      <Item title={url} subtitle={ADDRESS_HINT} trailing={copy} chevron={false} />
    </Group>
  );
}

function SignInItem({ state, action }: { state: SignIn; action: ReactNode }): ReactNode {
  return <Item title={state.title} subtitle={state.subtitle} subtitleTone={state.bad ? 'danger' : 'secondary'} trailing={action} chevron={false} />;
}

function SignInGroup({ connector, admin, onOpen }: { connector: OrgConnector; admin: boolean; onOpen: (open: Open) => void }): ReactNode {
  const state = signInOf(connector);
  const action = admin && state.action !== null ? <Button color="secondary" label={state.action} onPress={() => { onOpen(state.open); }} /> : undefined;
  return (
    <Group label={SIGN_IN}>
      <SignInItem state={state} action={action} />
    </Group>
  );
}

function NameGroup({ connector, admin, onPress }: { connector: OrgConnector; admin: boolean; onPress?: () => void }): ReactNode {
  return (
    <Group label={NAME}>
      <Item title={NAME} subtitle={NAME_HINT} value={connector.name} chevron={admin} onPress={onPress} />
    </Group>
  );
}

function MemberNote(): ReactNode {
  return (
    <Text size="xs" color="secondary">
      {MEMBER_NOTE}
    </Text>
  );
}

function AdminGroups({ connector, admin, remove }: { connector: OrgConnector; admin: boolean; remove?: () => void }): ReactNode {
  if (!admin) return <MemberNote />;
  return (
    <>
      <Group label="Copy">
        <CopyConnectorRow connector={connector} />
      </Group>
      <Group label="Danger">
        <Item title={`Remove ${connector.name}`} subtitle={`Every agent loses its ${connector.name} tools at once. You can add it again later.`} danger chevron={false} onPress={remove} />
      </Group>
    </>
  );
}

function Modals({ connector, open, onClose }: { connector: OrgConnector; open: Open; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  return (
    <>
      {open === 'sign-in' ? <SignInModal connector={connector} onClose={onClose} /> : null}
      {open === 'key' ? <KeyModal connector={connector} onClose={onClose} /> : null}
      <NameModal key={connector.name} title="Rename connector" action="Rename" placeholder={connector.name} initial={connector.name} failure="Could not rename the connector." open={open === 'rename'} onClose={onClose}
        onSubmit={async (name) => { const row = await renameOrgConnector(connector.id, name); await refreshOrgConnectors(client); return row; }} />
    </>
  );
}

export function ConnectorSettings({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  const client = useQueryClient();
  const technical = useTechnicalDetails();
  const [open, setOpen] = useState<Open>(null);
  const removing = useConfirm(async () => {
    await deleteOrgConnector(connector.id);
    await refreshOrgConnectors(client);
  }, 'Could not remove the connector.', () => { go({ kind: 'org-connectors' }); });
  return (
    <Groups>
      <AddressGroup url={connector.url} copy={<CopyAddress url={connector.url} />} />
      <SignInGroup connector={connector} admin={admin} onOpen={setOpen} />
      <NameGroup connector={connector} admin={admin} onPress={admin ? () => { setOpen('rename'); } : undefined} />
      <AdminGroups connector={connector} admin={admin} remove={removing.show} />
      {technical ? <ConnectorFacts connector={connector} /> : null}
      <Modals connector={connector} open={open} onClose={() => { setOpen(null); }} />
      <ConfirmDialog confirming={removing} title={`Remove ${connector.name}?`} lines={[`${connector.name} and its sign-in are removed, and every agent loses its tools at once.`]} action="Remove connector" name={connector.name} />
    </Groups>
  );
}

function SignInSkeleton({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  const narrow = useIsNarrow();
  const state = signInOf(connector);
  const action = admin && state.action !== null ? <ButtonSkeleton label={state.action} /> : undefined;
  return (
    <Group label={SIGN_IN}>
      {connector.auth === 'oauth' ? (
        <ItemSkeleton title={STATE_PENDING} subtitle={narrow || action !== undefined ? STATE_TEXT_WRAP_PENDING : STATE_TEXT_PENDING} trailing={action} />
      ) : (
        <SignInItem state={state} action={action} />
      )}
    </Group>
  );
}

const settled = (connector: OrgConnector): OrgConnector => ({ ...connector, verifiedAt: null, clientId: null });

function KnownSkeleton({ connector, admin }: { connector: OrgConnector; admin: boolean }): ReactNode {
  const technical = useTechnicalDetails();
  return (
    <Skeleton>
      <Groups>
        <AddressGroup url={connector.url} copy={<RoundSkeleton />} />
        <SignInSkeleton connector={connector} admin={admin} />
        <NameGroup connector={connector} admin={admin} />
        <AdminGroups connector={connector} admin={admin} />
        {technical ? <ConnectorFacts connector={settled(connector)} /> : null}
      </Groups>
    </Skeleton>
  );
}

function UnknownSkeleton({ admin }: { admin: boolean | undefined }): ReactNode {
  const narrow = useIsNarrow();
  return (
    <Skeleton>
      <Groups>
        <Group label={ADDRESS}>
          <ItemSkeleton title={URL_PENDING} subtitleText={ADDRESS_HINT} trailing={<RoundSkeleton />} />
        </Group>
        <Group label={SIGN_IN}>
          <ItemSkeleton title={STATE_PENDING} subtitle={narrow ? STATE_TEXT_WRAP_PENDING : STATE_TEXT_PENDING} />
        </Group>
        <Group label={NAME}>
          <Item title={NAME} subtitle={NAME_HINT} chevron={admin === true} trailing={<SkeletonText size="md" width={NAME_PENDING} />} />
        </Group>
        {admin === false ? <MemberNote /> : null}
      </Groups>
    </Skeleton>
  );
}

export function ConnectorSettingsSkeleton({ connector, admin }: { connector?: OrgConnector | undefined; admin?: boolean | undefined }): ReactNode {
  return connector === undefined ? <UnknownSkeleton admin={admin} /> : <KnownSkeleton connector={connector} admin={admin === true} />;
}
