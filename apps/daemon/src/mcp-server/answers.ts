export const CALL_TIMEOUT_MS = 120_000;
export const LIST_TIMEOUT_MS = 15_000;

export const NOT_SET_UP = 'Connectors are not set up on this agent yet: it links to its organization once an admin of the organization opens its page on metro.box. Try again after that.';
export const UNAVAILABLE = 'mcp.metro.box is unavailable, try again.';

export interface ConnectorResult {
  [key: string]: unknown;
  content: unknown[];
  isError?: boolean;
}

export const errorResult = (text: string): ConnectorResult => ({ content: [{ type: 'text', text }], isError: true });
