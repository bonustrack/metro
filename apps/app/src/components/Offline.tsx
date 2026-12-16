import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { boxesOf, serverLabel, type BoxServer } from '@metro-labs/client/api/servers';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import { type Selection } from '@metro-labs/client/selection';
import { Icon } from './Icon.js';
import { Group } from './ui/Group.js';
import { Item } from './ui/Item.js';
import { StateBlock } from './ui/StateBlock.js';
import { shortVersion } from '../lib/agent-line.js';
import { useLatestUsageQuery, useServerStatus, useServersQuery } from '../lib/queries.js';
import { useTechnicalDetails } from '../lib/technical.js';
import { useBootingState } from '../lib/use-launch.js';
import { LOCAL_NETWORK_BLOCKED } from '../lib/local-network-state.js';
import { useLocalNetworkBlocked } from '../lib/local-network.js';
import { machineAt, machineName } from '../lib/machines.js';
import { go } from '../lib/nav.js';

const OFFLINE_PAGES: Selection['kind'][] = ['agent-settings', 'settings'];

export const worksOffline = (kind: Selection['kind']): boolean => OFFLINE_PAGES.includes(kind);

const CHECK = 18;

interface Check {
  label: string;
  ok: boolean;
}

function Checks({ checks }: { checks: Check[] }): ReactNode {
  const palette = useKitPalette();
  return (
    <Column gap={4} margin={{ top: 4 }}>
      {checks.map((check) => (
        <Row key={check.label} gap={8} align="center">
          <Icon name={check.ok ? 'check' : 'ban'} size={CHECK} color={check.ok ? palette.success : palette.danger} />
          <Text size="xs" color={palette.text}>
            {check.label}
          </Text>
        </Row>
      ))}
    </Column>
  );
}

function useChecks(server: BoxServer | undefined, blocked: boolean): Check[] {
  const servers = useServersQuery();
  const usage = useLatestUsageQuery().data?.[server?.id ?? ''];
  const runs = usage === undefined || usage.cpu === null ? [] : [{ label: 'The server runs', ok: true }];
  const reach = servers.isSuccess ? [{ label: 'Your connection works', ok: true }] : [];
  const browser = blocked ? [{ label: 'This browser blocks local network access', ok: false }] : [];
  return [...runs, { label: 'Metro does not answer', ok: false }, ...reach, ...browser];
}

function GettingReady({ server, state }: { server: BoxServer; state: string }): ReactNode {
  const step = state === 'running' ? 'Installing Metro' : 'Starting the server';
  return (
    <StateBlock spinner title={`${serverLabel(server)} is getting ready`} text={`${step}. You can close this page.`}
      action={{ label: 'See progress', onPress: () => { go(machineAt(server.id, 'launch-log')); } }} />
  );
}

function MachineLink({ server }: { server: BoxServer }): ReactNode {
  if (!server.machine) return null;
  return (
    <Group label="Machine">
      <Item title={machineName(server)} subtitle="Its usage, size, storage and launch log" href={routeHash(machineAt(server.id))} />
    </Group>
  );
}

function OfflineState({ server, name, onRetry, link = true }: { server: BoxServer | undefined; name: string; onRetry: () => void; link?: boolean }): ReactNode {
  const technical = useTechnicalDetails();
  const blocked = useLocalNetworkBlocked();
  const checks = useChecks(server, blocked);
  const host = currentServer()?.host;
  const answer = technical && host !== undefined ? `Metro does not answer at ${host}.` : 'Metro does not answer.';
  return (
    <Column gap={40}>
      <StateBlock icon="server" danger title={`${name} is offline`} text={blocked ? `${answer} ${LOCAL_NETWORK_BLOCKED}` : answer}
        action={{ label: 'Try again', primary: true, onPress: onRetry }}>
        <Checks checks={checks} />
      </StateBlock>
      {server === undefined || !link ? null : <MachineLink server={server} />}
    </Column>
  );
}

function KnownServer({ server, onRetry, link }: { server: BoxServer; onRetry: () => void; link?: boolean }): ReactNode {
  const status = useServerStatus(server.host).data;
  const booting = useBootingState(server, status !== undefined && status.state !== 'live');
  const name = serverLabel(server);
  if (booting !== null) return <GettingReady server={server} state={booting} />;
  if (status?.state === 'updating') {
    const target = status.updatingTo === undefined ? '' : `To ${shortVersion(status.updatingTo)}. `;
    return <StateBlock spinner title={`${name} is updating`} text={`${target}Back in about a minute.`} />;
  }
  return <OfflineState server={server} name={name} onRetry={onRetry} link={link} />;
}

export function MachineDown({ server, onRetry }: { server: BoxServer; onRetry: () => void }): ReactNode {
  return <KnownServer server={server} onRetry={onRetry} link={false} />;
}

export function OfflinePanel({ onRetry }: { onRetry: () => void }): ReactNode {
  const servers = useServersQuery();
  const here = currentServer();
  const server = boxesOf(servers.data ?? []).find((s) => s.id === here?.id);
  if (server !== undefined) return <KnownServer server={server} onRetry={onRetry} />;
  return <OfflineState server={undefined} name="This agent" onRetry={onRetry} />;
}
