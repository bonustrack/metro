import { type ReactNode } from 'react';
import { activeAccount } from '@metro-labs/client/auth/account';
import { selectionProject, type Selection } from '@metro-labs/client/selection';
import { AdminArea } from './admin/AdminArea.js';
import { InviteButton } from './Members.js';
import { Organization, OrganizationGroups } from './Organization.js';
import { ConnectorsIdle, OrgConnectorList } from './OrgConnectors.js';
import { OrgConnectorPage } from './OrgConnectorPage.js';
import { AddConnectorPage } from './connectors/AddConnectorPage.js';
import { Settings } from './Settings.js';
import { ServerGate } from './gates.js';
import { AgentList } from './agents/AgentList.js';
import { AgentsIdle } from './agents/AgentsIdle.js';
import { ActivityPage } from './activity/ActivityHome.js';
import { Jump } from './jump/Jump.js';
import { LaunchFlow } from './launch/LaunchFlow.js';
import { DefaultRoute } from './models/DefaultRoute.js';
import { ModelAccount } from './models/ModelAccount.js';
import { ModelList, type ModelPick } from './models/ModelList.js';
import { AddModelAccountPage, ModelSignInPage } from './ModelAccountSetup.js';
import { ConnectAwsPage } from './OrganizationAws.js';
import { AppConnectPage } from './AppConnectPage.js';
import { YourAccount } from './shell/YourAccount.js';
import { Groups } from './ui/Group.js';
import { AppShell } from './shell/AppShell.js';
import { TabRoot } from './shell/TabRoot.js';
import { isAdminSelection, shellSectionOf } from '../lib/shell-sections.js';
import { isFocusPage } from '../lib/focus-pages.js';
import { useIsNarrow } from '../lib/media.js';
import { OrgUsagePage } from './models/OrgUsagePage.js';
import { usePhoneNotifications } from '../lib/phone-push.js';
import { ChatList } from './discussions/ChatList.js';
import { ChatPage } from './discussions/ChatPage.js';
import { NewChat } from './discussions/NewChat.js';
import { OrgSkillList, SkillsIdle, SkillsLink } from './skills/SkillList.js';
import { OrgSkillPage } from './skills/OrgSkillPage.js';
import { SkillRevisionPage } from './skills/SkillRevisions.js';
import { SkillSourcesPage } from './skills/SkillSources.js';
import { CopySkillsPage } from './skills/CopySkills.js';
import { NewSkillSourcePage } from './skills/NewSkillSource.js';

interface PageProps {
  selection: Selection;
  onLock: () => void;
  narrow: boolean;
}

function OrganizationRoot({ onLock }: { onLock: () => void }): ReactNode {
  const admin = activeAccount()?.role === 'admin';
  return (
    <TabRoot title="Organization" action={admin ? <InviteButton compact /> : undefined}>
      <Groups>
        <OrganizationGroups />
        <SkillsLink />
        <YourAccount onLock={onLock} />
      </Groups>
    </TabRoot>
  );
}

function modelsPage(selection: Selection, narrow: boolean): ReactNode {
  if (selection.kind === 'org-models') return narrow ? <ModelList pane={false} /> : <OrgUsagePage />;
  if (selection.kind === 'org-route') return <DefaultRoute />;
  if (selection.kind === 'org-usage') return <OrgUsagePage />;
  if (selection.kind === 'org-model') return <ModelAccount id={selection.id} />;
  return null;
}

const docked = (selection: Selection, narrow: boolean): boolean =>
  selection.kind === 'chat' || selection.kind === 'chat-new' || (selection.kind === 'chat-home' && !narrow);

function chatPage(selection: Selection, narrow: boolean): ReactNode {
  if (selection.kind === 'chat-home') return narrow ? <ChatList pane={false} /> : <NewChat />;
  if (selection.kind === 'chat-new') return <NewChat agent={selection.agent} />;
  return selection.kind === 'chat' ? <ChatPage key={selection.id} id={selection.id} worker={selection.worker} /> : null;
}

function skillsPage(selection: Selection, narrow: boolean): ReactNode {
  if (selection.kind === 'org-skills') return narrow ? <OrgSkillList pane={false} /> : <SkillsIdle />;
  if (selection.kind === 'org-skill') return <OrgSkillPage id={selection.id} />;
  if (selection.kind === 'org-skill-revision') return <SkillRevisionPage key={`${selection.id}:${String(selection.revision)}`} id={selection.id} revision={selection.revision} />;
  return selection.kind === 'org-skill-sources' ? <SkillSourcesPage /> : null;
}

function connectorsPage(selection: Selection, narrow: boolean): ReactNode {
  if (selection.kind === 'org-connectors') return narrow ? <OrgConnectorList pane={false} /> : <ConnectorsIdle />;
  return selection.kind === 'org-connector' ? <OrgConnectorPage id={selection.id} tab={selection.tab} agent={selection.agent} /> : null;
}

function organizationPage({ selection, onLock, narrow }: PageProps): ReactNode {
  const page = chatPage(selection, narrow) ?? skillsPage(selection, narrow) ?? connectorsPage(selection, narrow) ?? modelsPage(selection, narrow);
  if (page !== null) return page;
  if (selection.kind === 'settings') return <Settings />;
  if (selection.kind !== 'organization' && selection.kind !== 'members') return null;
  return narrow ? <OrganizationRoot onLock={onLock} /> : <Organization />;
}

function SectionPage(props: PageProps): ReactNode {
  const { selection, onLock, narrow } = props;
  if (selectionProject(selection) !== null) return <ServerGate selection={selection} onLock={onLock} />;
  const page = organizationPage(props);
  if (page !== null) return page;
  if (selection.kind === 'activity') return <ActivityPage agent={selection.agent} />;
  return narrow ? <AgentList pane={false} /> : <AgentsIdle />;
}

function modelPick(selection: Selection): ModelPick {
  if (selection.kind === 'org-model') return { kind: 'account', id: selection.id };
  if (selection.kind === 'org-usage' || selection.kind === 'org-models') return { kind: 'usage' };
  return selection.kind === 'org-route' ? { kind: 'route' } : null;
}

function skillPick(selection: Selection): string | null {
  if (selection.kind === 'org-skill' || selection.kind === 'org-skill-revision') return selection.id;
  return selection.kind === 'org-skill-sources' ? 'sources' : null;
}

function listOf(selection: Selection): ReactNode {
  const section = shellSectionOf(selection);
  if (section === 'agents') return <AgentList pane selected={selectionProject(selection)} />;
  if (section === 'chats') return <ChatList pane selected={selection.kind === 'chat' ? selection.id : null} />;
  if (section === 'connectors') return <OrgConnectorList pane selected={selection.kind === 'org-connector' ? selection.id : null} />;
  if (section === 'skills') return <OrgSkillList pane selected={skillPick(selection)} />;
  if (section === 'models') return <ModelList pane pick={modelPick(selection)} />;
  return null;
}

function FocusPage({ selection, onLock }: { selection: Selection; onLock: () => void }): ReactNode {
  if (selection.kind === 'org-model-add') return <AddModelAccountPage provider={selection.provider} />;
  if (selection.kind === 'org-model-sign-in') return <ModelSignInPage id={selection.id} />;
  if (selection.kind === 'org-aws') return <ConnectAwsPage />;
  if (selection.kind === 'org-connector-new') return <AddConnectorPage />;
  if (selection.kind === 'org-skill-source-new') return <NewSkillSourcePage />;
  if (selection.kind === 'org-skills-copy') return <CopySkillsPage />;
  if (selection.kind === 'app-connect') return <AppConnectPage grant={selection.grant} />;
  return <ServerGate selection={selection} onLock={onLock} />;
}

const CHAT_HOME: Selection = { kind: 'chat-home' };

export function UnlockedPage({ selection: routed, onLock }: { selection: Selection; onLock: () => void }): ReactNode {
  const selection = routed.kind === 'none' ? CHAT_HOME : routed;
  const narrow = useIsNarrow();
  usePhoneNotifications();
  if (isAdminSelection(selection)) return <AdminArea selection={selection} onLock={onLock} />;
  if (selection.kind === 'launch') return <LaunchFlow />;
  if (selection.kind === 'terminal') return <ServerGate selection={selection} onLock={onLock} />;
  if (isFocusPage(selection)) return <FocusPage selection={selection} onLock={onLock} />;
  return (
    <>
      <AppShell selection={selection} onLock={onLock} list={narrow ? null : listOf(selection)} dock={docked(selection, narrow)}>
        <SectionPage selection={selection} onLock={onLock} narrow={narrow} />
      </AppShell>
      <Jump />
    </>
  );
}
