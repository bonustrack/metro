import { type ReactNode, useEffect } from 'react';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { location } from '@metro-labs/client/platform';
import { routeHash } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { GitHubSourcePage } from '../GitHubSourcePage.js';
import { SkillPage } from '../SkillPage.js';
import { Skills } from '../Skills.js';
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { useAgentBox } from '../connectors/ConnectorEvents.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { BoxSkills } from './AgentSkills.js';
import { usesOrgSkills } from '../../lib/agent-skills.js';

export type SkillsSelection = Extract<Selection, { kind: 'skills' | 'skill' | 'skills-github' }>;

export const isSkillsSelection = (selection: Selection): selection is SkillsSelection =>
  selection.kind === 'skills' || selection.kind === 'skill' || selection.kind === 'skills-github';

function BoxPage({ selection }: { selection: SkillsSelection }): ReactNode {
  if (selection.kind === 'skill') return <SkillPage project={selection.project} id={selection.id} />;
  if (selection.kind === 'skills-github') return <GitHubSourcePage project={selection.project} />;
  return <Skills project={selection.project} />;
}

function Pending({ selection }: { selection: SkillsSelection }): ReactNode {
  if (selection.kind === 'skills') return <RowsSkeleton rows={3} trailing={false} />;
  return (
    <AgentDeepPage project={selection.project} tab="memory" trail={[{ label: 'Skills', href: routeHash({ kind: 'skills', project: selection.project }) }]}>
      <RowsSkeleton rows={3} trailing={false} />
    </AgentDeepPage>
  );
}

function ToSkills({ selection }: { selection: SkillsSelection }): ReactNode {
  useEffect(() => {
    location().replace(routeHash({ kind: 'skills', project: selection.project }));
  }, [selection.project]);
  return <Pending selection={selection} />;
}

export function AgentSkillsRoute({ selection }: { selection: SkillsSelection }): ReactNode {
  const server = currentServer();
  const box = useAgentBox(server?.host ?? null, false);
  if (server === null || box === null) return <Pending selection={selection} />;
  if (!usesOrgSkills(box)) return <BoxPage selection={selection} />;
  if (selection.kind !== 'skills') return <ToSkills selection={selection} />;
  return <BoxSkills agent={server.id} />;
}
