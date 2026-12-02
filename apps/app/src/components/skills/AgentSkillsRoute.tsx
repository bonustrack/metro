import { type ReactNode } from 'react';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { BoxSkills } from './AgentSkills.js';

export function AgentSkillsRoute(): ReactNode {
  const server = currentServer();
  if (server === null) return <RowsSkeleton rows={3} trailing={false} />;
  return <BoxSkills agent={server.id} />;
}
