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
  allow: string;
  caution?: string;
}

interface ConsentFacts {
  client: string;
  gateway: boolean;
  organization: string;
  returnTo: string;
  self: boolean;
  agents: boolean;
  chosen: string | null;
}

const AS_YOU = {
  note: 'It shows under Your keys on metro.box, where you can revoke it.',
  access: 'The app gets what is shared with you, under the same rules. A call that asks first waits for you on metro.box. For an admin, it can also make and change the skills of the organization.',
  connectors: 'Connectors and skills shared with you',
  memory: 'Memory collections shared with you',
};

const AS_AGENT = {
  note: 'It shows as an access key on the agent\'s page, where you can revoke it.',
  access: 'The app always gets the connectors of this agent, under the same rules and approvals.',
  connectors: 'Its connectors, through mcp.metro.box',
  memory: 'Its memory, through mcp.metro.box',
};

const GATEWAY_ACCESS = 'The app gets nothing else. It cannot read connectors or memory.';

function introText({ self, agents, gateway }: ConsentFacts): string {
  if (!self) return 'Choose the agent.';
  if (agents) return 'Choose who it acts as: yourself, or one of your agents.';
  return gateway ? 'It acts as you.' : 'It acts as you, with what is shared with you.';
}

function gatewayWords(facts: ConsentFacts): Partial<ConsentWords> {
  if (!facts.gateway) return {};
  return {
    title: `${facts.client} wants to use the AI models of ${facts.organization}`,
    access: GATEWAY_ACCESS,
    allow: 'Allow',
    caution: `Allow it only if you started this in ${facts.client} yourself. What it uses counts as your organization's usage.`,
  };
}

export function consentWords(facts: ConsentFacts): ConsentWords {
  const title = facts.self ? `Connect ${facts.client} to ${facts.organization}` : `${facts.client} wants to use an agent of ${facts.organization}`;
  return {
    title,
    text: `${introText(facts)} You will be sent back to ${facts.returnTo}.`,
    choice: facts.self ? 'Acts as' : 'Agent',
    allow: 'Connect',
    ...(facts.chosen === SELF ? AS_YOU : AS_AGENT),
    ...gatewayWords(facts),
  };
}

export function firstChoice(self: boolean, agents: readonly { id: string }[]): string | null {
  if (self) return SELF;
  return agents.length === 1 ? (agents[0]?.id ?? null) : null;
}

export function consentScopes(gateway: boolean, memory: boolean): AppScope[] {
  if (gateway) return ['gateway'];
  return memory ? ['connectors', 'memory'] : ['connectors'];
}

export function consentAnswer(decision: 'allow' | 'deny', chosen: string | null, scopes: AppScope[]): AppGrantAnswer | null {
  if (decision === 'deny') return { decision };
  if (chosen === null) return null;
  return chosen === SELF ? { decision, self: true, scopes } : { decision, agent: chosen, scopes };
}
