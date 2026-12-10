import { type ReactNode } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import type { ModelSettings, ProviderInfo } from '@metro-labs/client/api/model';
import { modelOrder } from '@metro-labs/client/api/model-order';
import type { ModelRoute, RouteSource } from '@metro-labs/client/api/model-route';
import type { OrgModels } from '@metro-labs/client/api/org-models';
import { activeAccount } from '@metro-labs/client/auth/account';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { helperItems, partsNeedUpdate, sourceLine, withRoute } from '../model-view.js';
import { MEMBER_NOTE, ownNote, ownRouteNote, RouteChoice, RouteChoiceSkeleton, UsageAndLinks, UsageAndLinksSkeleton, useEditing, type Editing } from '../models/AgentRoute.js';
import { RouteSetup, RouteSetupSkeleton } from '../models/RouteSetup.js';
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

const readOnlyNote = (source: RouteSource, route: ModelRoute | null, org: boolean): string => [sourceLine(source, route), org ? MEMBER_NOTE : ''].filter((part) => part !== '').join(' ');

const routeAdmin = (org: OrgModels | undefined, agent: string | null): boolean => (org?.admin ?? activeAccount()?.role === 'admin') && agent !== null;

function knownSource(org: OrgModels | undefined, agent: string | null, settings: ModelSettings | undefined): RouteSource {
  if (org === undefined) return settings === undefined ? 'organization' : settings.source;
  if (agent !== null && org.agents[agent] !== undefined) return 'agent';
  return org.default === null ? null : 'organization';
}

function pendingNote(org: OrgModels | undefined, agent: string | null, name: string, settings: ModelSettings | undefined): ReactNode {
  const admin = routeAdmin(org, agent);
  if (org === undefined && settings === undefined) return <SkeletonText size="xs" sample={admin ? ownRouteNote(name) : readOnlyNote('organization', null, true)} />;
  const source = knownSource(org, agent, settings);
  if (admin) return source === 'agent' ? undefined : ownRouteNote(name);
  return settings === undefined ? readOnlyNote(source, null, true) : readOnlyNote(settings.source, settings.route, true);
}

function ReadOnlyModels({ settings, org, orgError, name }: { settings: ModelSettings; org: OrgModels | undefined; orgError: Error | null; name: string }): ReactNode {
  const note = readOnlyNote(settings.source, settings.route, org !== undefined);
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

interface RouteSkeletonProps {
  org: OrgModels | undefined;
  agent: string | null;
  name: string;
  settings: ModelSettings | undefined;
}

function RouteSkeleton({ org, agent, name, settings }: RouteSkeletonProps): ReactNode {
  const admin = routeAdmin(org, agent);
  return (
    <Skeleton>
      <Groups>
        {admin ? <RouteChoiceSkeleton /> : null}
        <RouteSetupSkeleton who={name} mainNote={pendingNote(org, agent, name, settings)} editable={admin} />
        <UsageAndLinksSkeleton agent={agent} />
      </Groups>
    </Skeleton>
  );
}

interface LoadedProps {
  project: string;
  settings: ModelSettings;
  modelError: Error | null;
  org: OrgModels | undefined;
  orgError: Error | null;
  agent: string | null;
  name: string;
  outdated: ProviderInfo | null;
}

function LoadedRoute({ project, settings, modelError, org, orgError, agent, name, outdated }: LoadedProps): ReactNode {
  const admin = org?.admin === true && agent !== null;
  const partsOutdated = partsNeedUpdate(settings, org, agent);
  return (
    <Groups>
      <Problems settings={settings} error={modelError} outdated={outdated} partsOutdated={partsOutdated} project={project} />
      {admin && org !== undefined ? <Editable org={org} agent={agent} settings={settings} name={name} /> : <ReadOnlyModels settings={settings} org={org} orgError={orgError} name={name} />}
      <UsageAndLinks agent={agent} />
    </Groups>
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
  if (model.data === undefined && model.error !== null)
    return <ErrorState title="The model did not load" text={queryError(model.error, 'Could not read the model settings.')} onRetry={model.refetch} />;
  if (model.data === undefined || (org.data === undefined && org.error === null)) return <RouteSkeleton org={org.data} agent={agent} name={name} settings={model.data} />;
  return <LoadedRoute project={project} settings={model.data} modelError={model.error} org={org.data} orgError={org.error} agent={agent} name={name} outdated={outdated} />;
}
