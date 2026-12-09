import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { MCP_URL } from '@metro-labs/client/api/agent-keys';
import { CopyBlock } from '../CopyBlock.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { PageHeader } from '../ui/PageHeader.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { OwnKeys } from './OwnKeys.js';
import { WaitingForYou } from './AccessApprovals.js';
import { useAccessApprovals, useOwnAccessQuery } from '../../lib/access-queries.js';
import { ACCESS_TITLE, accessPageState } from '../../lib/own-access.js';
import { useOrgConnectorsQuery } from '../../lib/org-connector-queries.js';
import { queryError } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const INTRO = 'Use the connectors, skills, memory and models shared with you from your own tools.';
const SIGN_IN_NOTE = 'In claude.ai, ChatGPT, Cursor or Claude Code, add a custom connector with this address, sign in with Metro and choose Yourself. No key to copy: the app shows under Your keys, where you can revoke it.';

function SignInWithMetro(): ReactNode {
  return (
    <Group label="Sign in with Metro from an app" note={SIGN_IN_NOTE}>
      <Column padding={{ y: 14 }}>
        <CopyBlock label="MCP server" value={MCP_URL} />
      </Column>
    </Group>
  );
}

function Body(): ReactNode {
  const access = useOwnAccessQuery();
  const approvals = useAccessApprovals();
  const waiting = approvals.data ?? [];
  const connectors = useOrgConnectorsQuery(undefined, waiting.length > 0);
  const state = accessPageState(access, approvals, connectors);
  if (state === 'missing') return <StateBlock icon="key" title="Not available yet" text="Your own access comes with the next update of metro.box." />;
  if (state === 'failed') return <ErrorState title="Could not read your access" text={queryError(access.error, 'Metro did not answer.')} onRetry={access.refetch} />;
  if (state === 'loading' || access.data === undefined || access.data === null)
    return (
      <Group label="Your keys">
        <RowsSkeleton rows={2} />
      </Group>
    );
  return (
    <>
      <WaitingForYou approvals={waiting} error={approvals.error} retry={approvals.refetch} connectors={connectors} />
      <OwnKeys access={access.data} />
      <SignInWithMetro />
    </>
  );
}

export function AccessPage(): ReactNode {
  useDocumentTitle(ACCESS_TITLE);
  return (
    <Groups>
      <PageHeader title={ACCESS_TITLE} subtitle={INTRO} />
      <Body />
    </Groups>
  );
}
