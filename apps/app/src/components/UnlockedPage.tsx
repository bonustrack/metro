import { type ReactNode } from 'react';
import { activeAccount } from '@metro-labs/client/auth/account';
import { selectionProject, type Selection } from '@metro-labs/client/selection';
import { AdminArea } from './admin/AdminArea.js';
import { InviteButton } from './Members.js';
import { Organization, OrganizationGroups } from './Organization.js';
import { OrgConnectorList } from './OrgConnectors.js';
import { OrgConnectorPage } from './OrgConnectorPage.js';
import { AddConnectorPage } from './connectors/AddConnectorPage.js';
import { Projects } from './Projects.js';
import { Settings } from './Settings.js';
import { About } from './About.js';
import { WhatsNew } from './WhatsNew.js';
import { ServerGate } from './gates.js';
import { AgentList } from './agents/AgentList.js';
import { MachineList } from './machines/MachineList.js';
import { MachinePage } from './machines/MachinePage.js';
import { ActivityPage } from './activity/ActivityHome.js';
import { Jump } from './jump/Jump.js';
import { NewAgentPage } from './agents/NewAgentPage.js';
import { DefaultRoute } from './models/DefaultRoute.js';
import { ModelAccount } from './models/ModelAccount.js';
import { GatewayHome, ModelList } from './models/ModelList.js';
import { AddModelAccountPage, ModelSignInPage } from './ModelAccountSetup.js';
import { AppConnectPage } from './AppConnectPage.js';
import { Groups } from './ui/Group.js';
import { AppShell } from './shell/AppShell.js';
import { TabRoot } from './shell/TabRoot.js';
import { isAdminSelection, isPhonePane, shellSectionOf } from '../lib/shell-sections.js';
import { isFocusPage } from '../lib/focus-pages.js';
import { useIsNarrow } from '../lib/media.js';
import { OrgUsagePage } from './models/OrgUsagePage.js';
import { usePhoneNotifications } from '../lib/phone-push.js';
import { useLiveUpdates } from '../lib/live-updates.js';
import { useKeepLastScreen } from '../lib/reopen-screen.js';
import { ChatList } from './discussions/ChatList.js';
import { EditRoutinePage, NewRoutinePage } from './scheduled/EditRoutine.js';
import { KeptRoutinePage } from './scheduled/KeptRoutinePage.js';
import { OrgScheduled } from './scheduled/OrgScheduled.js';
import { ChatPage } from './discussions/ChatPage.js';
import { NewChat } from './discussions/NewChat.js';
import { OrgSkillList } from './skills/SkillList.js';
import { OrgSkillPage } from './skills/OrgSkillPage.js';
import { SkillRevisionPage } from './skills/SkillRevisions.js';
import { SkillSourcesPage } from './skills/SkillSources.js';
import { CopySkillsPage } from './skills/CopySkills.js';
import { NewSkillSourcePage } from './skills/NewSkillSource.js';
import { OrgMemoryPage } from './memory/OrgMemory.js';
import { NewStoreNote } from './memory/NewStoreNote.js';
import { StorePage } from './memory/StorePage.js';
import { AccessTable } from './people/AccessTable.js';
import { MemberPage } from './people/MemberPage.js';
import { RolePage } from './people/RolePage.js';
import { AccessPage } from './access/AccessPage.js';
import { AccessApprovalPage } from './access/AccessApprovals.js';

interface PageProps {
  selection: Selection;
  onLock: () => void;
  narrow: boolean;
}

function OrganizationRoot(): ReactNode {
  const admin = activeAccount()?.role === 'admin';
  return (
    <TabRoot title="Organization" action={admin ? <InviteButton /> : undefined}>
      <Groups>
        <OrganizationGroups />
      </Groups>
    </TabRoot>
  );
}

function modelsPage(selection: Selection, narrow: boolean): ReactNode {
  if (selection.kind === 'org-models') return narrow ? <ModelList /> : <GatewayHome />;
  if (selection.kind === 'org-route') return <DefaultRoute />;
  if (selection.kind === 'org-usage') return narrow ? <OrgUsagePage /> : <GatewayHome />;
  if (selection.kind === 'org-model') return <ModelAccount id={selection.id} />;
  return null;
}

const docked = (selection: Selection, narrow: boolean): boolean =>
  selection.kind === 'chat' || selection.kind === 'chat-new' || (selection.kind === 'chat-home' && !narrow);

function scheduledPage(selection: Selection): ReactNode {
  if (selection.kind === 'org-scheduled') return <OrgScheduled />;
  if (selection.kind === 'org-routine-new') return <NewRoutinePage agent={selection.agent} />;
  if (selection.kind !== 'org-routine') return null;
  return selection.edit === true ? <EditRoutinePage key={selection.id} id={selection.id} /> : <KeptRoutinePage key={selection.id} id={selection.id} />;
}

function chatPage(selection: Selection): ReactNode {
  if (selection.kind === 'chat-home') return <NewChat />;
  if (selection.kind === 'chat-new') return <NewChat agent={selection.agent} moved={selection.agent === undefined} />;
  return selection.kind === 'chat' ? <ChatPage key={selection.id} id={selection.id} worker={selection.worker} message={selection.message} /> : null;
}

function skillsPage(selection: Selection): ReactNode {
  if (selection.kind === 'org-skills') return <OrgSkillList />;
  if (selection.kind === 'org-skill') return <OrgSkillPage id={selection.id} />;
  if (selection.kind === 'org-skill-revision') return <SkillRevisionPage key={`${selection.id}:${String(selection.revision)}`} id={selection.id} revision={selection.revision} />;
  return selection.kind === 'org-skill-sources' ? <SkillSourcesPage /> : null;
}

function memoryPage(selection: Selection): ReactNode {
  if (selection.kind === 'org-memory') return <OrgMemoryPage />;
  if (selection.kind === 'org-memory-store') return <StorePage key={selection.id} id={selection.id} file={selection.file} />;
  return selection.kind === 'org-memory-note-new' ? <NewStoreNote id={selection.id} /> : null;
}

function connectorsPage(selection: Selection): ReactNode {
  if (selection.kind === 'org-connectors') return <OrgConnectorList />;
  return selection.kind === 'org-connector' ? <OrgConnectorPage id={selection.id} tab={selection.tab} agent={selection.agent} /> : null;
}

function machinesPage(selection: Selection): ReactNode {
  if (selection.kind === 'machines') return <MachineList />;
  return selection.kind === 'machine' ? <MachinePage key={selection.id} id={selection.id} tab={selection.tab} path={selection.path} /> : null;
}

const projectsPage = (selection: Selection): ReactNode => (selection.kind === 'org-projects' ? <Projects /> : null);

function newsPage({ kind }: PageProps['selection']): ReactNode {
  return kind === 'whats-new' || kind === 'all-changes' ? <WhatsNew view={kind} /> : null;
}

function organizationHome({ selection, narrow, onLock }: PageProps): ReactNode {
  if (selection.kind === 'org-role') return <RolePage id={selection.id} />;
  if (selection.kind === 'org-access') return <AccessTable />;
  if (selection.kind === 'org-member') return <MemberPage id={selection.id} />;
  if (selection.kind === 'settings') return <Settings onLock={onLock} />;
  if (selection.kind === 'about') return <About />;
  if (selection.kind === 'access') return <AccessPage />;
  if (selection.kind !== 'organization' && selection.kind !== 'members') return newsPage(selection);
  return narrow ? <OrganizationRoot /> : <Organization />;
}

function organizationPage(props: PageProps): ReactNode {
  const { selection, narrow } = props;
  return chatPage(selection) ?? scheduledPage(selection) ?? skillsPage(selection) ?? memoryPage(selection) ?? connectorsPage(selection) ?? machinesPage(selection) ?? projectsPage(selection) ?? modelsPage(selection, narrow) ?? organizationHome(props);
}

function SectionPage(props: PageProps): ReactNode {
  const { selection, onLock } = props;
  if (selectionProject(selection) !== null) return <ServerGate selection={selection} onLock={onLock} />;
  const page = organizationPage(props);
  if (page !== null) return page;
  if (selection.kind === 'activity') return <ActivityPage agent={selection.agent} />;
  return <AgentList />;
}

function chatsPane(selection: Selection, narrow: boolean): ReactNode {
  const section = shellSectionOf(selection);
  const shown = section === 'chats' || (!narrow && section === 'agents');
  return shown ? <ChatList selected={selection.kind === 'chat' ? selection.id : null} /> : null;
}

function FocusPage({ selection, onLock }: { selection: Selection; onLock: () => void }): ReactNode {
  if (selection.kind === 'org-model-add') return <AddModelAccountPage provider={selection.provider} />;
  if (selection.kind === 'org-model-sign-in') return <ModelSignInPage id={selection.id} />;
  if (selection.kind === 'org-connector-new') return <AddConnectorPage />;
  if (selection.kind === 'org-skill-source-new') return <NewSkillSourcePage />;
  if (selection.kind === 'org-skills-copy') return <CopySkillsPage />;
  if (selection.kind === 'app-connect') return <AppConnectPage grant={selection.grant} />;
  if (selection.kind === 'access-approval') return <AccessApprovalPage id={selection.id} />;
  return <ServerGate selection={selection} onLock={onLock} />;
}

const CHAT_HOME: Selection = { kind: 'chat-home' };

export function UnlockedPage({ selection: routed, onLock }: { selection: Selection; onLock: () => void }): ReactNode {
  const selection = routed.kind === 'none' ? CHAT_HOME : routed;
  const narrow = useIsNarrow();
  usePhoneNotifications();
  useLiveUpdates();
  useKeepLastScreen(selection);
  if (isAdminSelection(selection)) return <AdminArea selection={selection} onLock={onLock} />;
  if (selection.kind === 'launch') return <NewAgentPage />;
  if (selection.kind === 'terminal') return <ServerGate selection={selection} onLock={onLock} />;
  if (isFocusPage(selection)) return <FocusPage selection={selection} onLock={onLock} />;
  const tabPage = (at: Selection): ReactNode => isPhonePane(at) ? chatsPane(at, narrow) : <SectionPage selection={at} onLock={onLock} narrow={narrow} />;
  return (
    <>
      <AppShell selection={selection} onLock={onLock} list={chatsPane(selection, narrow)} dock={docked(selection, narrow)} tabPage={tabPage}>
        <SectionPage selection={selection} onLock={onLock} narrow={narrow} />
      </AppShell>
      <Jump />
    </>
  );
}
