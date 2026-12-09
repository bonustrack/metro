import type { AppGrantAnswer, AppScope } from '@metro-labs/client/api/oauth-grants';

export const SELF = 'self';

export interface ConsentWords {
  title: string;
  text: string;
  choice: string;
  note: string;
  access: string;
  connectors: string;
  memory: string;
}

interface ConsentFacts {
  client: string;
  organization: string;
  returnTo: string;
  self: boolean;
  agents: boolean;
  chosen: string | null;
}

const AS_YOU = {
  note: 'It shows under Your keys on metro.box, where you can revoke it.',
  access: 'The app gets what is shared with you, under the same rules. A call that asks first waits for you on metro.box.',
  connectors: 'Connectors and skills shared with you',
  memory: 'Memory collections shared with you',
};

const AS_AGENT = {
  note: 'It shows as an access key on the agent\'s page, where you can revoke it.',
  access: 'The app always gets the connectors of this agent, under the same rules and approvals.',
  connectors: 'Its connectors, through mcp.metro.box',
  memory: 'Its memory, through mcp.metro.box',
};

function introText(self: boolean, agents: boolean): string {
  if (!self) return 'Choose the agent.';
  return agents ? 'Choose who it acts as: yourself, or one of your agents.' : 'It acts as you, with what is shared with you.';
}

export function consentWords(facts: ConsentFacts): ConsentWords {
  const title = facts.self ? `Connect ${facts.client} to ${facts.organization}` : `${facts.client} wants to use an agent of ${facts.organization}`;
  return {
    title,
    text: `${introText(facts.self, facts.agents)} You will be sent back to ${facts.returnTo}.`,
    choice: facts.self ? 'Acts as' : 'Agent',
    ...(facts.chosen === SELF ? AS_YOU : AS_AGENT),
  };
}

export function firstChoice(self: boolean, agents: readonly { id: string }[]): string | null {
  if (self) return SELF;
  return agents.length === 1 ? (agents[0]?.id ?? null) : null;
}

const scopesOf = (memory: boolean): AppScope[] => (memory ? ['connectors', 'memory'] : ['connectors']);

export function consentAnswer(decision: 'allow' | 'deny', chosen: string | null, memory: boolean): AppGrantAnswer | null {
  if (decision === 'deny') return { decision };
  if (chosen === null) return null;
  return chosen === SELF ? { decision, self: true, scopes: scopesOf(memory) } : { decision, agent: chosen, scopes: scopesOf(memory) };
}
