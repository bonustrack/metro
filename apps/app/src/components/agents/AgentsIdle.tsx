import { type ReactNode } from 'react';
import { activeAccount } from '@metro-labs/client/auth/account';
import { StateBlock } from '../ui/StateBlock.js';
import { go } from '../../lib/nav.js';
import { ADD_AGENT_ADMIN, mayAddAgent } from '../../lib/launch-steps.js';

export function NoAgents(): ReactNode {
  const admin = mayAddAgent(activeAccount()?.role);
  return (
    <StateBlock
      icon="aiBot"
      title="No agents yet"
      text={admin ? 'An agent answers in your chats from its own server, or brings your connectors to Claude Code.' : ADD_AGENT_ADMIN}
      action={admin ? { label: 'New agent', primary: true, onPress: () => { go({ kind: 'launch' }); } } : undefined}
    />
  );
}
