import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { ChoicePicker } from '@stage-labs/kit/react-native/choice-picker';
import type { OrganizationRow } from '@metro-labs/client/api/auth';
import { activeAccount } from '@metro-labs/client/auth/account';
import { FieldLabel } from './FieldLabel.js';
import { ErrorState } from './ui/ErrorState.js';
import { RowsSkeleton } from './ui/RowsSkeleton.js';
import { StateBlock } from './ui/StateBlock.js';
import { copyOrganizationName, copyTarget, copyTargets } from '../lib/organization-copy.js';
import { queryError, useOrganizationsQuery } from '../lib/queries.js';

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

function Destination({ targets, value, disabled, onChange }: { targets: OrganizationRow[]; value: string; disabled: boolean; onChange: (value: string) => void }): ReactNode {
  const options = targets.map((row) => ({ value: row.id, label: copyOrganizationName(row) }));
  return (
    <Column gap={6}>
      <FieldLabel>Destination organization</FieldLabel>
      <ChoicePicker variant="mutuallyExclusive" options={options} value={value === '' ? [] : [value]} disabled={disabled} accessibility={{ label: 'Destination organization' }} onChange={(picked) => { onChange(picked[0] ?? ''); }} />
    </Column>
  );
}

export function CopyDestination({ state, busy, empty }: { state: CopyDestinationState; busy: boolean; empty: string }): ReactNode {
  const { organizations, targets, target, choose } = state;
  if (organizations.error !== null) return <ErrorState title="Could not load organizations" text={queryError(organizations.error, 'Metro did not answer.')} onRetry={organizations.refetch} />;
  if (organizations.data === undefined) return <RowsSkeleton rows={2} />;
  if (targets.length === 0) return <StateBlock icon="officeBuilding" title="No destination organization" text={empty} />;
  return <Destination targets={targets} value={target?.id ?? ''} disabled={busy} onChange={choose} />;
}
