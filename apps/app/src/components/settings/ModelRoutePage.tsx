import { type ReactNode } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import type { ModelSettings, ProviderInfo } from '@metro-labs/client/api/model';
import { modelOrder } from '@metro-labs/client/api/model-order';
import type { OrgModels } from '@metro-labs/client/api/org-models';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { ErrorState } from '../ui/ErrorState.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { helperItems, partsNeedUpdate, sourceLine, withRoute } from '../model-view.js';
import { MEMBER_NOTE, ownNote, RouteChoice, UsageAndLinks, useEditing, type Editing } from '../models/AgentRoute.js';
import { RouteSetup } from '../models/RouteSetup.js';
import { Control, NoteRow } from './rows.js';
import { useLinkWords, useRetryLink, type LinkWords } from '../../lib/auto-enroll.js';
import { useModelQuery, useOrgModelsQuery } from '../../lib/model-queries.js';
import { queryError } from '../../lib/queries.js';
import { useAgentName } from '../../lib/agent-hooks.js';
import { useOutdatedProvider } from '../../lib/outdated-provider.js';
import { useDocumentTitle } from '../../lib/title.js';
import { GatewayNotShared } from '../people/NotShared.js';
import { gatewayRefused } from '../../lib/not-shared.js';

const SYNC_FAILED = 'Could not reach the organization’s models, so the agent keeps the last setup it had.';

function EditableModels({ editing, settings, name }: { editing: Editing; settings: ModelSettings; name: string }): ReactNode {
  const { control, scope } = editing;
  const items = modelOrder(withRoute(settings, scope.route, scope.connections));
  const helpers = helperItems(settings, scope.route?.helpers ?? null, scope.connections);
  return <RouteSetup items={items} helperItems={helpers} effort={scope.route?.effort ?? {}} who={name} mainNote={ownNote(editing, name)} edit={{ control, scope }} />;
}

function ReadOnlyModels({ settings, org, orgError, name }: { settings: ModelSettings; org: OrgModels | undefined; orgError: Error | null; name: string }): ReactNode {
  const note = [sourceLine(settings.source, settings.route), org === undefined ? '' : MEMBER_NOTE].filter((part) => part !== '').join(' ');
  const error = orgError === null ? null : queryError(orgError, 'Could not read the organization’s models.');
  return <RouteSetup items={modelOrder(settings)} helperItems={helperItems(settings, settings.helpers?.route ?? null)} effort={settings.effort ?? {}} who={name} mainNote={note} error={error} />;
}

function LinkRow({ words }: { words: LinkWords }): ReactNode {
  const retry = useRetryLink();
  if (words.error === null) return <NoteRow text={words.line} danger={words.danger} />;
  return (
    <Control title="This agent could not link to the organization" note={words.error} noteTone="danger">
      <Button size="sm" color="secondary" label="Try again" onPress={retry} />
    </Control>
  );
}

function problemLines(settings: ModelSettings, error: Error | null, linking: boolean, outdated: ProviderInfo | null): string[] {
  const syncError = linking ? null : (settings.sync?.error ?? null);
  const explained = linking || (outdated !== null && settings.route === null);
  return [
    error === null ? null : 'Could not refresh the model settings. Showing the last reading.',
    syncError === null ? null : `${SYNC_FAILED} ${syncError}`,
    explained ? null : settings.reason,
  ].filter((line): line is string => line !== null);
}

interface ProblemsProps {
  settings: ModelSettings;
  error: Error | null;
  outdated: ProviderInfo | null;
  partsOutdated: boolean;
  project: string;
}

function UpdateRow({ what, project }: { what: string; project: string }): ReactNode {
  return <Item title={`Update Metro to use ${what}`} subtitle="Open Settings, then Metro version under Server." subtitleTone="danger" href={routeHash({ kind: 'agent-settings', project })} />;
}

function Problems({ settings, error, outdated, partsOutdated, project }: ProblemsProps): ReactNode {
  const link = useLinkWords(settings.sync);
  const lines = problemLines(settings, error, link !== null, outdated);
  if (lines.length === 0 && link === null && outdated === null && !partsOutdated) return null;
  return (
    <Group label="Needs attention">
      {link === null ? null : <LinkRow words={link} />}
      {outdated === null ? null : <UpdateRow what={outdated.label} project={project} />}
      {partsOutdated ? <UpdateRow what="the worker models and the effort" project={project} /> : null}
      {lines.map((line) => (
        <NoteRow key={line} text={line} danger />
      ))}
    </Group>
  );
}

function Editable({ org, agent, settings, name }: { org: OrgModels; agent: string; settings: ModelSettings; name: string }): ReactNode {
  const editing = useEditing(org, agent);
  return (
    <>
      <RouteChoice editing={editing} name={name} />
      <EditableModels editing={editing} settings={settings} name={name} />
    </>
  );
}

export function ModelRoutePage({ project }: { project: string }): ReactNode {
  useDocumentTitle('Gateway');
  const model = useModelQuery();
  const org = useOrgModelsQuery();
  const name = useAgentName();
  const agent = currentServer()?.id ?? null;
  const outdated = useOutdatedProvider();
  if (gatewayRefused(org.error)) return <GatewayNotShared />;
  if (model.data === undefined) {
    if (model.error === null) return <RowsSkeleton rows={3} />;
    return <ErrorState title="The model did not load" text={queryError(model.error, 'Could not read the model settings.')} onRetry={model.refetch} />;
  }
  const admin = org.data?.admin === true && agent !== null;
  const partsOutdated = partsNeedUpdate(model.data, org.data, agent);
  return (
    <Groups>
      <Problems settings={model.data} error={model.error} outdated={outdated} partsOutdated={partsOutdated} project={project} />
      {admin && org.data !== undefined ? <Editable org={org.data} agent={agent} settings={model.data} name={name} /> : <ReadOnlyModels settings={model.data} org={org.data} orgError={org.error} name={name} />}
      <UsageAndLinks agent={agent} />
    </Groups>
  );
}
