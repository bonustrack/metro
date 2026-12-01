import { Fragment, type ReactNode, useState } from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { syncBoxSkills, type SkillListing } from '@metro-labs/client/api/claude';
import type { SkillMove } from '@metro-labs/client/api/box-skills';
import type { SkillRow } from '@metro-labs/client/api/org-skills';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { FileMark, SkillMark } from './SkillMark.js';
import { isSkillAdmin } from './SkillList.js';
import { givenLine, metroSkillsOf, serverFactsOf, SHADOWED_LINE, syncWords, type ServerFacts } from '../../lib/agent-skills.js';
import { refreshSkillList, useAgentSkillsQuery } from '../../lib/org-skill-queries.js';
import { queryError, refreshClaudeSkills, useClaudeSkillsQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const GIVEN = 'Skills';
const SERVER = 'Server';
const METRO = 'From Metro';
const NONE = 'This agent has no skills from the organization yet.';
const MEMBER_NOTE = 'Only an admin of the organization gives skills to agents.';
const SERVER_NOTE = 'The server checks for changes about once a minute and loads them between tasks.';
const METRO_NOTE = "Metro's own skills ship with Metro and are read only.";
const METRO_MISSING = "Metro's own skills are not on this server yet.";

type Facts = ServerFacts | null | 'pending';

const factsOf = (listing: UseQueryResult<SkillListing>): Facts => {
  if (listing.data !== undefined) return serverFactsOf(listing.data);
  return listing.error === null ? 'pending' : null;
};

function GiveRow(): ReactNode {
  const palette = useKitPalette();
  return <Item title="Give skills" subtitle="Choose them in the organization's Skills section" leading={<Icon name="plus" size={ICON_SIZE.md} color={palette.link} />} href={routeHash({ kind: 'org-skills' })} />;
}

function givenNote(rows: readonly SkillRow[], admin: boolean): string | undefined {
  return [rows.length === 0 ? NONE : null, admin ? null : MEMBER_NOTE].filter((part) => part !== null).join(' ') || undefined;
}

function GivenRow({ skill, facts }: { skill: SkillRow; facts: ServerFacts | null }): ReactNode {
  const line = givenLine(skill, facts);
  return <Item title={skill.name} subtitle={line} subtitleTone={line === SHADOWED_LINE ? 'danger' : 'secondary'} leading={<SkillMark skill={skill} />} href={routeHash({ kind: 'org-skill', id: skill.id })} />;
}

function GivenGroup({ agent, facts }: { agent: string; facts: Facts }): ReactNode {
  const given = useAgentSkillsQuery(agent);
  const admin = isSkillAdmin();
  if (given.data === undefined && given.error !== null) return <ErrorState title="Could not load this agent's skills" text={queryError(given.error, 'Metro did not answer.')} onRetry={given.refetch} />;
  if (given.data === undefined || facts === 'pending')
    return (
      <Group label={GIVEN}>
        <RowsSkeleton rows={2} trailing={false} />
      </Group>
    );
  return (
    <Group label={GIVEN} note={givenNote(given.data, admin)}>
      {given.data.map((skill) => <GivenRow key={skill.id} skill={skill} facts={facts} />)}
      {admin ? <GiveRow /> : null}
    </Group>
  );
}

function useSyncNow(): { busy: boolean; error: string | null; run: () => void } {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (): void => {
    setBusy(true);
    setError(null);
    syncBoxSkills()
      .then(() => Promise.all([refreshClaudeSkills(client), refreshSkillList(client)]))
      .catch((err: unknown) => {
        setError(queryError(err, 'The server could not sync its skills.'));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, run };
}

function NotMoved({ move }: { move: SkillMove | null }): ReactNode {
  return (
    <Fragment>
      {(move?.refused ?? []).map((skill) => (
        <Item key={skill.name} title={skill.name} subtitle={`Not moved to the organization: ${skill.reason}`} subtitleTone="danger" chevron={false} />
      ))}
      {move === null || move.source === null ? null : <Item title="GitHub source" subtitle={`Not moved to the organization, so this server keeps syncing it: ${move.source.problem}`} subtitleTone="danger" chevron={false} />}
    </Fragment>
  );
}

function SyncState({ listing, given }: { listing: SkillListing; given: readonly SkillRow[] | undefined }): ReactNode {
  const admin = isSkillAdmin();
  const sync = useSyncNow();
  const words = syncWords(listing.org, given);
  const button = admin && listing.org !== null ? <Button size="sm" color="secondary" label="Sync now" loading={sync.busy} disabled={sync.busy} onPress={sync.run} /> : undefined;
  return (
    <Group label={SERVER} note={listing.org === null ? undefined : SERVER_NOTE} error={sync.error}>
      <Item title={words.title} danger={words.bad} subtitle={words.detail ?? undefined} chevron={false} trailing={button} />
      <NotMoved move={listing.org?.imported ?? null} />
    </Group>
  );
}

function ServerGroup({ agent, listing }: { agent: string; listing: UseQueryResult<SkillListing> }): ReactNode {
  const given = useAgentSkillsQuery(agent);
  if (listing.data === undefined && listing.error !== null) return <ErrorState title="Could not read the skills on the server" text={queryError(listing.error, 'The agent did not answer.')} onRetry={listing.refetch} />;
  if (listing.data === undefined || given.isPending)
    return (
      <Group label={SERVER}>
        <RowsSkeleton rows={1} trailing={isSkillAdmin()} />
      </Group>
    );
  return <SyncState listing={listing.data} given={given.data} />;
}

function MetroGroup({ listing }: { listing: UseQueryResult<SkillListing> }): ReactNode {
  if (listing.data === undefined)
    return listing.error === null ? (
      <Group label={METRO}>
        <RowsSkeleton rows={3} trailing={false} />
      </Group>
    ) : null;
  const own = metroSkillsOf(listing.data.skills);
  return (
    <Group label={METRO} note={own.length === 0 ? METRO_MISSING : METRO_NOTE}>
      {own.map((skill) => (
        <Item key={skill.id} title={skill.name} subtitle={skill.description === '' ? undefined : skill.description} leading={<FileMark icon="book" />} chevron={false} />
      ))}
    </Group>
  );
}

export function BoxSkills({ agent }: { agent: string }): ReactNode {
  const listing = useClaudeSkillsQuery();
  useDocumentTitle('Skills');
  return (
    <Groups>
      <GivenGroup agent={agent} facts={factsOf(listing)} />
      <ServerGroup agent={agent} listing={listing} />
      <MetroGroup listing={listing} />
    </Groups>
  );
}

export function RemoteSkillsPage({ agent }: { agent: string }): ReactNode {
  useDocumentTitle('Skills');
  return (
    <AgentDeepPage project={agent} tab="home" trail={[{ label: 'Skills' }]} title="Skills" subtitle="The organization's skills this agent has.">
      <GivenGroup agent={agent} facts={null} />
    </AgentDeepPage>
  );
}
