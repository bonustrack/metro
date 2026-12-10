import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { assignOrgConnector, setOrgConnectorAgentPolicy, unassignOrgConnector, type OrgConnector } from '@metro-labs/client/api/org-connectors';
import type { ToolPolicy } from '@metro-labs/client/api/policy';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { Group, Groups } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonText, SwitchSkeleton } from '../ui/Skeleton.js';
import { StateBlock, StateBlockSkeleton } from '../ui/StateBlock.js';
import { ConnectorEvents, type AgentBox } from './ConnectorEvents.js';
import { ButtonSkeleton } from './ConnectorSettings.js';
import { ToolExplorer, ToolExplorerSkeleton } from './ToolExplorer.js';
import { eventRows, eventSubtitle, stateWords } from '../../lib/connector-events.js';
import { refreshOrgConnectors } from '../../lib/org-connector-queries.js';
import { queryError } from '../../lib/queries.js';
import { logError } from '../../lib/log.js';
import { useIsNarrow } from '../../lib/media.js';
import { useTechnicalDetails } from '../../lib/technical.js';

interface AgentRulesProps {
  connector: OrgConnector;
  agentId: string;
  name: string | null;
  admin: boolean;
  box: AgentBox | null;
  onRemoved: () => void;
}

const RESET = 'Reset to the organization';
const DANGER = 'Danger';
const NAME_STAND_IN = 'Agent';
const SUBTITLE_LINES = 2;
const EVENT_DETAIL_LINES = 2;
const NOT_HELD_PENDING = 236;
const REMOVE_PENDING = 196;
const LOSES_PENDING = 220;

const isEmpty = (policy: ToolPolicy): boolean => policy.read === undefined && policy.write === undefined && Object.keys(policy.tools ?? {}).length === 0;

const ownPolicy = (connector: OrgConnector, agentId: string): ToolPolicy | undefined => connector.agents.find((agent) => agent.id === agentId)?.policy;

const followsOrganization = (connector: OrgConnector, agentId: string): boolean => {
  const own = ownPolicy(connector, agentId);
  return own === undefined || isEmpty(own);
};

export const agentSubtitle = (connector: Pick<OrgConnector, 'name'>, name: string): string => `${connector.name} tools for ${name}. ${name} can only be stricter than the organization.`;

export function AgentSubtitleSkeleton({ connector, name }: { connector: Pick<OrgConnector, 'name'>; name: string }): ReactNode {
  return <SkeletonText size="xs" sample={agentSubtitle(connector, name)} numberOfLines={SUBTITLE_LINES} />;
}

const notHeldText = (name: string, admin: boolean): string => (admin ? `Add it to give ${name} these tools.` : 'An admin of the organization can add it.');

const eventsNote = (name: string, connector: string, admin: boolean): string =>
  admin ? `${name} is told when one of these happens in ${connector}.` : `Only an admin of the organization can change what ${name} receives.`;

interface Reset {
  shown: boolean;
  busy: boolean;
  empty: boolean;
  reset: () => void;
}

function useReset(connector: OrgConnector, agentId: string): Reset {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const reset = (): void => {
    setBusy(true);
    setOrgConnectorAgentPolicy(connector.id, agentId, {})
      .then(() => refreshOrgConnectors(client))
      .catch(logError('connector-reset'))
      .finally(() => { setBusy(false); });
  };
  return { shown: ownPolicy(connector, agentId) !== undefined, busy, empty: followsOrganization(connector, agentId), reset };
}

function useSaveRules(connector: string, agentId: string): (next: ToolPolicy) => Promise<void> {
  const client = useQueryClient();
  return async (next) => {
    await setOrgConnectorAgentPolicy(connector, agentId, next);
    await refreshOrgConnectors(client);
  };
}

export function ResetRules({ connector, agentId }: { connector: OrgConnector; agentId: string }): ReactNode {
  const narrow = useIsNarrow();
  const reset = useReset(connector, agentId);
  if (!reset.shown || narrow) return null;
  return <Button color="secondary" label={RESET} loading={reset.busy} disabled={reset.busy || reset.empty} onPress={reset.reset} />;
}

export function ResetRulesSkeleton({ connector, agentId }: { connector: OrgConnector | undefined; agentId: string }): ReactNode {
  const narrow = useIsNarrow();
  const held = connector === undefined || ownPolicy(connector, agentId) !== undefined;
  if (!held || narrow) return null;
  return <ButtonSkeleton label={RESET} />;
}

function ResetRow({ connector, agentId, name }: { connector: OrgConnector; agentId: string; name: string }): ReactNode {
  const reset = useReset(connector, agentId);
  if (reset.empty) return null;
  return <Item title={RESET} subtitle={`${name} follows only the rules of the organization again.`} chevron={false} onPress={reset.busy ? undefined : reset.reset} />;
}

interface NamedProps {
  connector: OrgConnector;
  agentId: string;
  name: string;
  admin: boolean;
}

function NotAssigned({ connector, agentId, name, admin }: NamedProps): ReactNode {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = (): void => {
    setBusy(true);
    setError(null);
    assignOrgConnector(connector.id, agentId)
      .then(() => refreshOrgConnectors(client))
      .catch((err: unknown) => { setError(queryError(err, `Could not add ${connector.name}.`)); })
      .finally(() => { setBusy(false); });
  };
  return (
    <StateBlock icon="plug" title={`${name} does not have ${connector.name}`} text={error ?? notHeldText(name, admin)}
      action={admin ? { label: `Add ${connector.name}`, busy, onPress: add } : undefined} />
  );
}

interface PendingProps {
  connector: OrgConnector;
  agentId: string;
  admin: boolean;
}

function EventsSkeleton({ connector, agentId, admin }: PendingProps): ReactNode {
  const technical = useTechnicalDetails();
  const rows = eventRows(connector, agentId);
  if (rows.length === 0) return null;
  return (
    <Skeleton>
      <Group label="Events" note={<SkeletonText size="xs" sample={eventsNote(NAME_STAND_IN, connector.name, admin)} />}>
        {rows.map((row) => {
          const words = stateWords(row, connector.name);
          return <Item key={row.name} title={row.title} subtitle={eventSubtitle(row, technical)} detail={words?.text} detailTone={words?.tone} detailLines={EVENT_DETAIL_LINES} trailing={<SwitchSkeleton />} />;
        })}
      </Group>
    </Skeleton>
  );
}

function DangerSkeleton({ ownRules }: { ownRules: boolean }): ReactNode {
  const narrow = useIsNarrow();
  return (
    <Skeleton>
      <Group label={DANGER}>
        {narrow && ownRules ? <Item title={RESET} subtitlePending chevron={false} /> : null}
        <ItemSkeleton title={REMOVE_PENDING} subtitle={LOSES_PENDING} />
      </Group>
    </Skeleton>
  );
}

export function RulesSkeleton({ admin }: { admin: boolean }): ReactNode {
  return (
    <Groups>
      <ToolExplorerSkeleton editable={admin} />
      {admin ? <DangerSkeleton ownRules={false} /> : null}
    </Groups>
  );
}

interface DangerProps {
  connector: OrgConnector;
  agentId: string;
  name: string | null;
  onRemove: () => void;
}

function Danger({ connector, agentId, name, onRemove }: DangerProps): ReactNode {
  const narrow = useIsNarrow();
  if (name === null) return <DangerSkeleton ownRules={!followsOrganization(connector, agentId)} />;
  return (
    <Group label={DANGER}>
      {narrow ? <ResetRow connector={connector} agentId={agentId} name={name} /> : null}
      <Item title={`Remove ${connector.name} from ${name}`} subtitle={`${name} loses these tools at once.`} danger chevron={false} onPress={onRemove} />
    </Group>
  );
}

export function AgentRules({ connector, agentId, name, admin, box, onRemoved }: AgentRulesProps): ReactNode {
  const client = useQueryClient();
  const save = useSaveRules(connector.id, agentId);
  const held = connector.agents.find((agent) => agent.id === agentId);
  const removing = useConfirm(async () => {
    await unassignOrgConnector(connector.id, agentId);
    await refreshOrgConnectors(client);
  }, `Could not remove ${connector.name}.`, onRemoved);
  if (held === undefined)
    return name === null ? <StateBlockSkeleton icon="plug" title={NOT_HELD_PENDING} sample={notHeldText(NAME_STAND_IN, admin)} /> : <NotAssigned connector={connector} agentId={agentId} name={name} admin={admin} />;
  return (
    <Groups>
      {name === null ? <EventsSkeleton connector={connector} agentId={agentId} admin={admin} /> : <ConnectorEvents connector={connector} agentId={agentId} name={name} admin={admin} box={box} />}
      <ToolExplorer connector={connector} scope={{ policy: held.policy, organization: connector.policy }} editable={admin} save={save} />
      {admin ? <Danger connector={connector} agentId={agentId} name={name} onRemove={removing.show} /> : null}
      {name === null ? null : <ConfirmDialog confirming={removing} title={`Remove ${connector.name} from ${name}?`} lines={[`${name} loses the ${connector.name} tools at once. You can add it again later.`]} action="Remove" word={name} />}
    </Groups>
  );
}
