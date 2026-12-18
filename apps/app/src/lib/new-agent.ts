export const mayAddAgent = (role: string | null | undefined): boolean => role === 'admin';

export const ADD_AGENT_ADMIN = 'Only an admin of the organization can add an agent.';
