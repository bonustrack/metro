import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { ChoicePicker } from '@stage-labs/kit/react-native/choice-picker';
import type { OrganizationRow } from '@metro-labs/client/api/auth';
import { activeAccount } from '@metro-labs/client/auth/account';
import { FieldLabel } from './FieldLabel.js';
import { ErrorState } from './ui/ErrorState.js';
import { Skeleton, SkeletonBlock, SkeletonText } from './ui/Skeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { copyOrganizationName, copyTarget, copyTargets } from '../lib/organization-copy.js';
import { queryError, useOrganizationsQuery } from '../lib/queries.js';

const LABEL = 'Destination organization';
const RADIO = 20;
const RADIO_GAP = 10;
const OPTION_GAP = 12;
const TARGETS_PENDING = [104, 76] as const;

export interface CopyDestinationState {
  organizations: ReturnType<typeof useOrganizationsQuery>;
  targets: OrganizationRow[];
  target: OrganizationRow | undefined;
  choose: (value: string) => void;
}

function useCopyTarget(targets: OrganizationRow[], loaded: boolean): [OrganizationRow | undefined, (value: string) => void] {
  const [organization, setOrganization] = useState<string | null>(null);
  const target = copyTarget(targets, organization ?? '');
  if (loaded && organization === null) setOrganization(targets.length === 1 ? targets[0]?.id ?? '' : '');
  else if (loaded && organization !== '' && target === undefined) setOrganization('');
  return [target, setOrganization];
}

export function useCopyDestination(): CopyDestinationState {
  const organizations = useOrganizationsQuery();
  const targets = copyTargets(organizations.data ?? [], activeAccount()?.organization ?? null);
  const [target, choose] = useCopyTarget(targets, organizations.data !== undefined);
  return { organizations, targets, target, choose };
}

function DestinationFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <Column gap={6}>
      <FieldLabel>{LABEL}</FieldLabel>
      {children}
    </Column>
  );
}

function Destination({ targets, value, disabled, onChange }: { targets: OrganizationRow[]; value: string; disabled: boolean; onChange: (value: string) => void }): ReactNode {
  const options = targets.map((row) => ({ value: row.id, label: copyOrganizationName(row) }));
  return (
    <DestinationFrame>
      <ChoicePicker variant="mutuallyExclusive" options={options} value={value === '' ? [] : [value]} disabled={disabled} accessibility={{ label: LABEL }} onChange={(picked) => { onChange(picked[0] ?? ''); }} />
    </DestinationFrame>
  );
}

function DestinationSkeleton(): ReactNode {
  return (
    <DestinationFrame>
      <Skeleton>
        <Column gap={OPTION_GAP}>
          {TARGETS_PENDING.map((width) => (
            <Row key={width} align="center" gap={RADIO_GAP}>
              <SkeletonBlock width={RADIO} height={RADIO} radius={RADIO / 2} />
              <SkeletonText size="xs" width={width} />
            </Row>
          ))}
        </Column>
      </Skeleton>
    </DestinationFrame>
  );
}

export function CopyDestination({ state, busy, empty }: { state: CopyDestinationState; busy: boolean; empty: string }): ReactNode {
  const { organizations, targets, target, choose } = state;
  if (organizations.error !== null) return <ErrorState title="Could not load organizations" text={queryError(organizations.error, 'Metro did not answer.')} onRetry={organizations.refetch} />;
  if (organizations.data === undefined) return <DestinationSkeleton />;
  if (targets.length === 0) return <StateBlock icon="officeBuilding" title="No destination organization" text={empty} />;
  return <Destination targets={targets} value={target?.id ?? ''} disabled={busy} onChange={choose} />;
}
