import { type ReactNode } from 'react';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { BoxSkills } from './AgentSkills.js';

export function AgentSkillsRoute(): ReactNode {
  return <BoxSkills agent={currentServer()?.id ?? null} />;
}
