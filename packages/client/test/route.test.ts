import { beforeEach, describe, expect, test } from 'bun:test';
import { isApprovalId, routeHash, routeSelection } from '../src/route.js';
import { APP_ORIGIN, APPROVAL_ID_RE, approvalLink } from '../../http/src/approval-rules.ts';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import type { Selection } from '../src/selection.js';
import { noteRoutedOrganization, routedOrganization, splitOrganization } from '../src/auth/org-route.js';
import { routedDaemon, routedSegment } from '../src/auth/daemon.js';
import { installTestAccount, TEST_ORGANIZATION } from './account-fixture.js';
import { clearAccount, storeAccount } from '../src/auth/account.js';
import { forgetAgents, rememberAgents } from '../src/auth/agent-route.js';
import { forgetOrganizations, rememberOrganizations } from '../src/auth/known-organizations.js';
import { readItem } from '../src/platform.js';

beforeEach(() => {
  clearAccount();
  forgetOrganizations();
  noteRoutedOrganization(null);
});

const HOSTS = ['127.0.0.1:8420', 'localhost:8421', 'jelsoft-chan-rooms.tail1234.ts.net', 'suzy.tail1234.ts.net'];

describe('the first segment is the daemon', () => {
  test('every page round-trips for every kind of host', () => {
    for (const project of HOSTS) {
      const cases: Selection[] = [
        { kind: 'home', project },
        { kind: 'run', project },
        { kind: 'chats', project },
        { kind: 'station', project, accountId: 'a1-e5036b5f' },
        { kind: 'station', project, accountId: 'a1-e5036b5f', rule: 'write' },
        { kind: 'station', project, accountId: 'a1', rule: 'exceptions' },
        { kind: 'station', project, accountId: 'a1', rule: 'exceptions/close_channel' },
        { kind: 'station', project, accountId: 'a1', rule: 'exceptions/notion.search' },
        { kind: 'station', project, accountId: 'a1', rule: 'exceptions/gmail:send/draft' },
        { kind: 'tools', project },
        { kind: 'tools', project, connector: 'aB3-_xYz9Qw' },
        { kind: 'sessions', project, claudeProject: null, id: null },
        { kind: 'sessions', project, claudeProject: '-home-me-proj', id: null },
        { kind: 'sessions', project, claudeProject: '-home-me-proj', id: '11111111-2222-4333-8444-555555555555' },
        { kind: 'memory', project, claudeProject: null, file: null },
        { kind: 'claude', project },
        { kind: 'skills', project },
        { kind: 'scheduled', project },
        { kind: 'scheduled-job', project, id: 'cron-agent:0123abcd' },
        { kind: 'scheduled-job', project, id: 'timer:memory-daily.timer' },
        { kind: 'memory', project, claudeProject: '-Users-less-Cursor-bonustrack-metro', file: 'project_cli_redesign.md' },
        { kind: 'memory', project, claudeProject: '-root', file: 'entities/people/less.md' },
        { kind: 'memory', project, claudeProject: '-root', file: 'entities/people' },
      ];
      for (const selection of cases) expect(routeSelection(routeHash(selection))).toEqual(selection);
    }
    expect(routeHash({ kind: 'tools', project: 'x.tail1234.ts.net' })).toBe('#/x.tail1234.ts.net/tools');
    expect(routeHash({ kind: 'station', project: 'x.tail1234.ts.net', accountId: 'a1', rule: 'exceptions/gmail:send/draft' })).toBe('#/x.tail1234.ts.net/channel/a1/exceptions/gmail%3Asend%2Fdraft');
    expect(routeSelection('#/x.tail1234.ts.net/channel/a1/exceptions/notion.search')).toEqual({ kind: 'station', project: 'x.tail1234.ts.net', accountId: 'a1', rule: 'exceptions/notion.search' });
    expect(routeSelection('#/x.tail1234.ts.net/channel/a1/exceptions/%E0%A4%A')).toEqual({ kind: 'station', project: 'x.tail1234.ts.net', accountId: 'a1', rule: 'exceptions/%E0%A4%A' });
    expect(routeHash({ kind: 'home', project: '127.0.0.1:8420' })).toBe('#/127.0.0.1:8420');
    expect(routeSelection('#/127.0.0.1:8420/')).toEqual({ kind: 'home', project: '127.0.0.1:8420' });
  });

  test('the address of the removed voice page opens the channels', () => {
    expect(routeSelection('#/x.tail1234.ts.net/voice')).toEqual({ kind: 'chats', project: 'x.tail1234.ts.net' });
  });

  test('the fixed pages win over a host that happens to spell their name', () => {
    expect(routeSelection('#/settings')).toEqual({ kind: 'settings' });
    expect(routeSelection('#/admin')).toEqual({ kind: 'admin' });
    expect(routeHash({ kind: 'admin' })).toBe('#/admin');
    expect(routeSelection('#/admin/users')).toEqual({ kind: 'admin-users' });
    expect(routeSelection('#/admin/organizations')).toEqual({ kind: 'admin-organizations' });
    expect(routeHash({ kind: 'admin-agents' })).toBe('#/admin/agents');
    expect(routeSelection('#/admin/users/user_01HXYZ')).toEqual({ kind: 'admin-user', id: 'user_01HXYZ' });
    expect(routeHash({ kind: 'admin-user', id: 'user_01HXYZ' })).toBe('#/admin/users/user_01HXYZ');
    expect(routeSelection('#/admin/organizations/org_01FIXTUREORG00000')).toEqual({ kind: 'admin-organization', id: 'org_01FIXTUREORG00000' });
    expect(routeHash({ kind: 'admin-organization', id: 'org_01FIXTUREORG00000' })).toBe('#/admin/organizations/org_01FIXTUREORG00000');
    expect(routeSelection('#/admin/users/a/b')).toEqual({ kind: 'none' });
    expect(routeSelection('#/connect')).toEqual({ kind: 'none' });
    expect(routeSelection('#/connect/http%3A%2F%2F127.0.0.1%3A8420')).toEqual({ kind: 'none' });
    expect(routeSelection('#/login')).toEqual({ kind: 'none' });
    expect(routeSelection('#/login?redirect=%2Fhost.example.com')).toEqual({ kind: 'none' });
  });

  test('the root is the chats home, the agents list is /agents, and a server id is a first segment like a host', () => {
    for (const root of ['#/', '#', '', '/']) expect(routeSelection(root)).toEqual({ kind: 'chat-home' });
    expect(routeHash({ kind: 'chat-home' })).toBe('#/');
    expect(routeSelection('#/agents')).toEqual({ kind: 'servers' });
    expect(routeHash({ kind: 'servers' })).toBe('#/agents');
    expect(routeSelection('#/aB3-_xYz9Qw')).toEqual({ kind: 'home', project: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/aB3-_xYz9Qw/channels')).toEqual({ kind: 'chats', project: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/aB3-_xYz9Qw/model')).toEqual({ kind: 'model', project: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/aB3-_xYz9Qw/access')).toEqual({ kind: 'agent-access', project: 'aB3-_xYz9Qw' });
    expect(routeHash({ kind: 'agent-access', project: 'aB3-_xYz9Qw' })).toBe('#/aB3-_xYz9Qw/access');
    expect(routeSelection('#/aB3-_xYz9Qw/settings')).toEqual({ kind: 'agent-settings', project: 'aB3-_xYz9Qw' });
    expect(routeHash({ kind: 'agent-settings', project: 'aB3-_xYz9Qw' })).toBe('#/aB3-_xYz9Qw/settings');
    expect(routeHash({ kind: 'model', project: 'aB3-_xYz9Qw' })).toBe('#/aB3-_xYz9Qw/model');
    expect(routeSelection('#/aB3-_xYz9Qw/terminal')).toEqual({ kind: 'terminal', project: 'aB3-_xYz9Qw' });
    expect(routeHash({ kind: 'terminal', project: 'aB3-_xYz9Qw' })).toBe('#/aB3-_xYz9Qw/terminal');
    expect(routeHash({ kind: 'tools', project: 'aB3-_xYz9Qw' })).toBe('#/aB3-_xYz9Qw/tools');
  });

  test('Run stays scoped through slugs and agent switching', () => {
    expect(routeSelection('#/demo-agent/run')).toEqual({ kind: 'run', project: 'demo-agent' });
    expect(routeSelection('#/demo-org/demo-agent/run')).toEqual({ kind: 'run', project: 'demo-agent' });
    expect(routeHash({ kind: 'run', project: 'demo-agent' })).toBe('#/demo-org/demo-agent/run');
  });

  test('an agent slug named run remains scoped to the known organization', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'demo-org' });
    for (const organization of ['demo-org', TEST_ORGANIZATION]) {
      expect(splitOrganization(`#/${organization}/run`)).toEqual({ organization, rest: '#/run' });
      expect(routeSelection(`#/${organization}/run`)).toEqual({ kind: 'home', project: 'run' });
      expect(routeSelection(`#/${organization}/run/run`)).toEqual({ kind: 'run', project: 'run' });
      expect(routeSelection(`#/${organization}/run/model`)).toEqual({ kind: 'model', project: 'run' });
      expect(routedSegment(`#/${organization}/run/run`)).toBe('run');
    }
    const selection: Selection = { kind: 'run', project: 'run' };
    expect(routeHash(selection)).toBe('#/demo-org/run/run');
    expect(routeSelection(routeHash(selection))).toEqual(selection);
    expect(routeSelection('#/another-agent/run')).toEqual({ kind: 'run', project: 'another-agent' });
  });

  test('what is not a route', () => {
    for (const bad of [
      '#/host with space/connectors',
      '#/x.tail1234.ts.net/agents',
      '#/x.tail1234.ts.net/agent/aB3-_xYz9Qw',
      '#/x.tail1234.ts.net/members',
      '#/x.tail1234.ts.net/connector/short',
      '#/x.tail1234.ts.net/channel/../etc',
      '#/x.tail1234.ts.net/channel/a1/send',
      '#/x.tail1234.ts.net/channel/a1/exceptions/a b',
      '#/x.tail1234.ts.net/memory/-x/a b',
      '#/x.tail1234.ts.net/sessions/-x/id with space',
      '#/-leadingdash/connectors',
    ])
      expect(routeSelection(bad)).toEqual({ kind: 'none' });
  });

  test('routeHash of a selection without a project falls back to the root', () => {
    expect(routeHash({ kind: 'none' })).toBe('#/');
  });

  test('#/launch is a page of its own', () => {
    expect(routeSelection('#/launch')).toEqual({ kind: 'launch' });
    expect(routeSelection('#/members')).toEqual({ kind: 'members' });
    expect(routeHash({ kind: 'members' })).toBe('#/members');
    expect(routeSelection('#/organization')).toEqual({ kind: 'organization' });
    expect(routeHash({ kind: 'organization' })).toBe('#/organization');
    expect(routeHash({ kind: 'launch' })).toBe('#/launch');
    expect(routeSelection('#/launch/').kind).not.toBe('launch');
  });

  test('#/activity is the live connector activity, an organization page', () => {
    expect(routeSelection('#/activity')).toEqual({ kind: 'activity' });
    expect(routeHash({ kind: 'activity' })).toBe('#/activity');
    expect(routeSelection('#/activity/').kind).not.toBe('activity');
    expect(routeSelection('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/activity')).toEqual({ kind: 'activity' });
    expect(routeHash({ kind: 'activity' })).toBe('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/activity');
    routeSelection('#/settings');
  });

  test('#/activity/<agent id> is the live activity of one agent', () => {
    expect(routeSelection('#/activity/aB3-_xYz9Qw')).toEqual({ kind: 'activity', agent: 'aB3-_xYz9Qw' });
    expect(routeHash({ kind: 'activity', agent: 'aB3-_xYz9Qw' })).toBe('#/activity/aB3-_xYz9Qw');
    expect(routeSelection('#/activity/aB3-_xYz9Qw?x=1')).toEqual({ kind: 'activity', agent: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/activity/not-an-id').kind).toBe('none');
    expect(routeSelection('#/activity/aB3-_xYz9Qw/').kind).toBe('none');
    expect(routeSelection('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/activity/aB3-_xYz9Qw')).toEqual({ kind: 'activity', agent: 'aB3-_xYz9Qw' });
    expect(routeHash({ kind: 'activity', agent: 'aB3-_xYz9Qw' })).toBe('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/activity/aB3-_xYz9Qw');
    expect(routeHash({ kind: 'activity' })).toBe('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/activity');
    routeSelection('#/settings');
  });

  test('the organization Connectors page and one connector of it are organization pages', () => {
    expect(routeSelection('#/organization/connectors')).toEqual({ kind: 'org-connectors' });
    expect(routeHash({ kind: 'org-connectors' })).toBe('#/organization/connectors');
    expect(routeSelection('#/organization/connectors/aB3-_xYz9Qw')).toEqual({ kind: 'org-connector', id: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/organization/connectors/aB3-_xYz9Qw?org_connector=handoff')).toEqual({ kind: 'org-connector', id: 'aB3-_xYz9Qw' });
    expect(routeHash({ kind: 'org-connector', id: 'aB3-_xYz9Qw' })).toBe('#/organization/connectors/aB3-_xYz9Qw');
    expect(routeSelection('#/organization/connectors/not-an-id').kind).toBe('none');
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeSelection('#/stage-labs/organization/connectors')).toEqual({ kind: 'org-connectors' });
    expect(routeSelection('#/stage-labs/organization/connectors/aB3-_xYz9Qw')).toEqual({ kind: 'org-connector', id: 'aB3-_xYz9Qw' });
    expect(routeHash({ kind: 'org-connector', id: 'aB3-_xYz9Qw' })).toBe('#/stage-labs/organization/connectors/aB3-_xYz9Qw');
    expect(routeSelection('#/stage-labs/aB3-_xYz9Qw/connectors')).toEqual({ kind: 'tools', project: 'aB3-_xYz9Qw' });
  });

  test('the chats are organization pages: the list, a new chat (with or without an agent) and one chat', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const cases: [string, Selection][] = [
      ['#/stage-labs', { kind: 'chat-home' }],
      ['#/stage-labs/agents', { kind: 'servers' }],
      ['#/stage-labs/chat/new', { kind: 'chat-new' }],
      ['#/stage-labs/chat/new/emma0000001', { kind: 'chat-new', agent: 'emma0000001' }],
      ['#/stage-labs/chat/aB3-_xYz9Qw', { kind: 'chat', id: 'aB3-_xYz9Qw' }],
      ['#/stage-labs/chat/aB3-_xYz9Qw/worker/toolu_01AbC-9_x', { kind: 'chat', id: 'aB3-_xYz9Qw', worker: 'toolu_01AbC-9_x' }],
      ['#/stage-labs/chat/aB3-_xYz9Qw/message/mS9-_kLm2Np', { kind: 'chat', id: 'aB3-_xYz9Qw', message: 'mS9-_kLm2Np' }],
    ];
    for (const [hash, selection] of cases) {
      expect(routeSelection(hash)).toEqual(selection);
      expect(routeHash(selection)).toBe(hash);
    }
    expect(routeSelection('#/stage-labs/chat/not-an-id').kind).toBe('none');
    expect(routeSelection('#/c/aB3-_xYz9Qw')).toEqual({ kind: 'shared-chat', id: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/c/aB3-_xYz9Qw?x=1')).toEqual({ kind: 'shared-chat', id: 'aB3-_xYz9Qw' });
    expect(routeHash({ kind: 'shared-chat', id: 'aB3-_xYz9Qw' })).toBe('#/c/aB3-_xYz9Qw');
    for (const bad of ['#/c', '#/c/', '#/c/short', '#/c/aB3-_xYz9Qw/more', '#/c/aB3-_xYz9Qw9', '#/c/aB3%2F_xYz9Q']) expect(routeSelection(bad).kind).not.toBe('shared-chat');
    for (const bad of ['', 'a b', 'a/', 'a//b', 'a/b/c/d/e', 'a%20b', 'x'.repeat(129)]) expect(routeSelection(`#/stage-labs/chat/aB3-_xYz9Qw/worker/${bad}`).kind).toBe('none');
    expect(routeSelection('#/stage-labs/chat/aB3-_xYz9Qw/worker/toolu_1/toolu_2')).toEqual({ kind: 'chat', id: 'aB3-_xYz9Qw', worker: 'toolu_1/toolu_2' });
    expect(routeHash({ kind: 'chat', id: 'aB3-_xYz9Qw', worker: 'toolu_1/toolu_2' })).toEndWith('/chat/aB3-_xYz9Qw/worker/toolu_1/toolu_2');
    for (const bad of ['', 'short', 'mS9-_kLm2Np9', 'mS9-_kLm2Np/more', 'mS9%2F_kLm2N']) expect(routeSelection(`#/stage-labs/chat/aB3-_xYz9Qw/message/${bad}`).kind).toBe('none');
    expect(routeSelection('#/stage-labs/chat')).toEqual({ kind: 'chat-home' });
    expect(routeSelection('#/chat/aB3-_xYz9Qw')).toEqual({ kind: 'chat', id: 'aB3-_xYz9Qw' });
  });

  test('a connector has a Tools, an Agents and a Settings address, one per agent, and an add page', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const id = 'aB3-_xYz9Qw';
    const agent = 'emma0000001';
    const cases: [string, Selection][] = [
      [`#/stage-labs/organization/connectors/${id}/agents`, { kind: 'org-connector', id, tab: 'agents' }],
      [`#/stage-labs/organization/connectors/${id}/settings`, { kind: 'org-connector', id, tab: 'settings' }],
      [`#/stage-labs/organization/connectors/${id}/agents/${agent}`, { kind: 'org-connector', id, tab: 'agents', agent }],
      ['#/stage-labs/organization/connectors/new', { kind: 'org-connector-new' }],
    ];
    for (const [hash, selection] of cases) {
      expect(routeSelection(hash)).toEqual(selection);
      expect(routeHash(selection)).toBe(hash);
    }
    expect(routeHash({ kind: 'org-connector', id, agent })).toBe(`#/stage-labs/organization/connectors/${id}/agents/${agent}`);
    expect(routeSelection(`#/stage-labs/organization/connectors/${id}/settings/${agent}`).kind).toBe('none');
    expect(routeSelection(`#/stage-labs/organization/connectors/${id}/agents/short`).kind).toBe('none');
    expect(routeSelection(`#/stage-labs/organization/connectors/${id}/tools`).kind).toBe('none');
  });

  test('the organization Gateway page is an organization page, and an agent keeps its own Gateway page', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: null });
    expect(routeSelection('#/organization/models')).toEqual({ kind: 'org-models' });
    expect(routeHash({ kind: 'org-models' })).toEndWith('/organization/models');
    expect(routeSelection('#/organization/models/x').kind).toBe('none');
    expect(routeSelection('#/organization/models?openrouter=orA00000001')).toEqual({ kind: 'org-models' });
    expect(routeSelection('#/organization/models/default')).toEqual({ kind: 'org-route' });
    expect(routeSelection('#/organization/menu')).toEqual({ kind: 'menu' });
    expect(routeHash({ kind: 'menu' })).toEndWith('/organization/menu');
    expect(routeSelection('#/organization/models/aB3-_xYz9Qw')).toEqual({ kind: 'org-model', id: 'aB3-_xYz9Qw' });
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeHash({ kind: 'org-route' })).toBe('#/stage-labs/organization/models/default');
    expect(routeHash({ kind: 'org-model', id: 'aB3-_xYz9Qw' })).toBe('#/stage-labs/organization/models/aB3-_xYz9Qw');
    expect(routeSelection('#/stage-labs/organization/models/aB3-_xYz9Qw')).toEqual({ kind: 'org-model', id: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/stage-labs/organization/models')).toEqual({ kind: 'org-models' });
    expect(routeHash({ kind: 'org-models' })).toBe('#/stage-labs/organization/models');
    expect(routeSelection('#/stage-labs/aB3-_xYz9Qw/model')).toEqual({ kind: 'model', project: 'aB3-_xYz9Qw' });
  });
});

describe('pages that replaced dialogs have their own addresses', () => {
  const agent = 'aB3-_xYz9Qw';

  test('every agent page round-trips', () => {
    const cases: Selection[] = [
      { kind: 'add-chat', project: agent },
      { kind: 'add-chat', project: agent, station: 'telegram-bot' },
      { kind: 'backup', project: agent },
      { kind: 'agent-profile', project: agent },
      { kind: 'access-keys', project: agent },
      { kind: 'agent-activity', project: agent },
      { kind: 'run', project: agent, view: 'session' },
      { kind: 'run', project: agent, view: 'about' },
      { kind: 'run', project: agent, view: 'worker', id: 'task-1' },
      { kind: 'run', project: agent, view: 'event', id: '3f9a2b1c7d4e5f60' },
    ];
    for (const selection of cases) expect(routeSelection(routeHash(selection))).toEqual(selection);
    expect(routeHash({ kind: 'run', project: agent, view: 'event', id: 'k_9-x' })).toEndWith(`/${agent}/run/event/k_9-x`);
    expect(routeHash({ kind: 'run', project: agent, view: 'worker', id: 'task-1' })).toEndWith(`/${agent}/run/worker/task-1`);
    expect(routeSelection(`#/${agent}/run/helper/task-1`)).toEqual({ kind: 'run', project: agent, view: 'worker', id: 'task-1' });
    expect(routeHash({ kind: 'add-chat', project: agent, station: 'xmtp' })).toEndWith(`/${agent}/chats/add/xmtp`);
    expect(routeHash({ kind: 'access-keys', project: agent })).toEndWith(`/${agent}/keys`);
    expect(routeHash({ kind: 'agent-activity', project: agent })).toEndWith(`/${agent}/activity`);
  });

  test('the activity of an agent page and the organization activity of one agent keep apart', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeSelection(`#/stage-labs/${agent}/activity`)).toEqual({ kind: 'agent-activity', project: agent });
    expect(routeSelection(`#/stage-labs/activity/${agent}`)).toEqual({ kind: 'activity', agent });
    expect(routeSelection(`#/laptop/keys`)).toEqual({ kind: 'access-keys', project: 'laptop' });
    routeSelection('#/settings');
  });

  test('the addresses of the removed Secret keys open the agent Settings', () => {
    for (const old of ['secrets', 'secrets/recent']) {
      const selection = routeSelection(`#/${agent}/${old}`);
      expect(selection).toEqual({ kind: 'agent-settings', project: agent });
      expect(routeHash(selection)).toEndWith(`/${agent}/settings`);
    }
  });

  test('a run detail without what it names opens the run page', () => {
    expect(routeSelection(`#/${agent}/run/helper`)).toEqual({ kind: 'run', project: agent });
    expect(routeSelection(`#/${agent}/run/session/x`)).toEqual({ kind: 'run', project: agent });
    expect(routeSelection(`#/${agent}/run/event/a%20b`)).toEqual({ kind: 'none' });
    expect(routeSelection(`#/${agent}/run/other`)).toEqual({ kind: 'none' });
    expect(routeSelection(`#/${agent}/chats/add/Bad Station`)).toEqual({ kind: 'none' });
  });

  test('the organization pages round-trip', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const cases: Selection[] = [{ kind: 'org-model-add' }, { kind: 'org-model-add', provider: 'codex' }, { kind: 'org-model-sign-in', id: agent }];
    for (const selection of cases) expect(routeSelection(routeHash(selection))).toEqual(selection);
    expect(routeSelection('#/stage-labs/organization/aws')).toEqual({ kind: 'none' });
    expect(routeHash({ kind: 'org-model-add', provider: 'openrouter' })).toBe('#/stage-labs/organization/models/add/openrouter');
    expect(routeHash({ kind: 'org-model-sign-in', id: agent })).toBe(`#/stage-labs/organization/models/${agent}/sign-in`);
    expect(routeSelection('#/stage-labs/organization/models/add')).toEqual({ kind: 'org-model-add' });
    routeSelection('#/settings');
  });

  test('a role has its page under the organization, and only a role id opens it', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const id = 'role_01JSALES0000000000000000AB';
    const page: Selection = { kind: 'org-role', id };
    expect(routeHash(page)).toBe(`#/stage-labs/organization/roles/${id}`);
    for (const hash of [`#/stage-labs/organization/roles/${id}`, `#/${TEST_ORGANIZATION}/organization/roles/${id}`, `#/organization/roles/${id}`]) expect(routeSelection(hash)).toEqual(page);
    for (const bad of ['organization/roles', `organization/roles/${id}/`, `organization/roles/${id.toLowerCase()}`, 'organization/roles/role_short', `organization/roles/${agent}`, `organization/role/${id}`])
      expect(routeSelection(`#/stage-labs/${bad}`).kind).toBe('none');
    routeSelection('#/settings');
  });

  test('a member has a page under the organization, and only a membership id opens it', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const id = 'om_01JMEMBER000000000000000AB';
    const page: Selection = { kind: 'org-member', id };
    expect(routeHash(page)).toBe(`#/stage-labs/organization/members/${id}`);
    expect(routeSelection(`#/stage-labs/organization/members/${id}`)).toEqual(page);
    for (const bad of ['organization/members', `organization/members/${id}/`, 'organization/members/om_short', `organization/members/role_${id.slice(3)}`]) expect(routeSelection(`#/stage-labs/${bad}`).kind).toBe('none');
    routeSelection('#/settings');
  });

  test('the table of who can use which agent has its own address', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeHash({ kind: 'org-access' })).toBe('#/stage-labs/organization/access');
    expect(routeSelection('#/stage-labs/organization/access')).toEqual({ kind: 'org-access' });
    routeSelection('#/settings');
  });

  test('an app sign-in opens with or without an organization in the address', () => {
    expect(routeSelection('#/connect/grant000001')).toEqual({ kind: 'app-connect', grant: 'grant000001' });
    expect(routeSelection('#/stage-labs/connect/grant000001')).toEqual({ kind: 'app-connect', grant: 'grant000001' });
    expect(routeSelection('#/connect/short')).toEqual({ kind: 'none' });
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeHash({ kind: 'app-connect', grant: 'grant000001' })).toBe('#/stage-labs/connect/grant000001');
    routeSelection('#/settings');
  });
});

describe('box page addresses', () => {
  test('the old claude address opens the harness page', () => {
    expect(routeSelection('#/suzy00000001/claude')).toEqual({ kind: 'claude', project: 'suzy00000001' });
  });
});

describe('the organization rides in front of every scoped route', () => {
  test('an organization id is split off the hash and remembered; a host or an agent id is not', () => {
    expect(splitOrganization('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/members')).toEqual({ organization: 'org_01ABCDEFGHIJKLMNOPQRSTUVWX', rest: '#/members' });
    expect(splitOrganization('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX')).toEqual({ organization: 'org_01ABCDEFGHIJKLMNOPQRSTUVWX', rest: '#/' });
    expect(splitOrganization('#/aB3-_xYz9Qw/model')).toEqual({ organization: null, rest: '#/aB3-_xYz9Qw/model' });
    expect(splitOrganization('#/x.tail1234.ts.net')).toEqual({ organization: null, rest: '#/x.tail1234.ts.net' });
    expect(routeSelection('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/members')).toEqual({ kind: 'members' });
    expect(routedOrganization()).toBe('org_01ABCDEFGHIJKLMNOPQRSTUVWX');
    expect(routeSelection('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/aB3-_xYz9Qw/channels')).toEqual({ kind: 'chats', project: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/settings')).toEqual({ kind: 'settings' });
    expect(routedOrganization()).toBeNull();
    expect(routedDaemon('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/aB3-_xYz9Qw/model')).toBeNull();
    expect(routedSegment('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/aB3-_xYz9Qw/model')).toBe('aB3-_xYz9Qw');
    expect(routedDaemon('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX')).toBeNull();
    expect(routedDaemon('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/x.tail1234.ts.net')).toBe('https://x.tail1234.ts.net');
    expect(routedDaemon('#/stage-labs/tony/model')).toBeNull();
    expect(routedDaemon('#/stage-labs/tony')).toBeNull();
    expect(routedDaemon('#/stage-labs/127.0.0.1:8420')).toBe('http://127.0.0.1:8420');
  });

  test('routeHash prefixes the routed organization, else the account one, and never the global pages', () => {
    routeSelection('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX');
    expect(routeHash({ kind: 'chat-home' })).toBe('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX');
    expect(routeHash({ kind: 'servers' })).toBe('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/agents');
    expect(routeHash({ kind: 'members' })).toBe('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/members');
    expect(routeHash({ kind: 'launch' })).toBe('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/launch');
    expect(routeHash({ kind: 'model', project: 'aB3-_xYz9Qw' })).toBe('#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/aB3-_xYz9Qw/model');
    expect(routeHash({ kind: 'settings' })).toBe('#/settings');
    routeSelection('#/settings');
    installTestAccount();
    expect(routeHash({ kind: 'chat-home' })).toBe(`#/${TEST_ORGANIZATION}`);
    expect(routeHash({ kind: 'servers' })).toBe(`#/${TEST_ORGANIZATION}/agents`);
    expect(routeHash({ kind: 'tools', project: 'aB3-_xYz9Qw' })).toBe(`#/${TEST_ORGANIZATION}/aB3-_xYz9Qw/tools`);
  });

  test('a slug is an organization segment too, and the account slug wins over the id in every hash', () => {
    expect(splitOrganization('#/stage-labs/members')).toEqual({ organization: 'stage-labs', rest: '#/members' });
    expect(splitOrganization('#/members')).toEqual({ organization: null, rest: '#/members' });
    expect(splitOrganization('#/settings')).toEqual({ organization: null, rest: '#/settings' });
    expect(splitOrganization('#/aB3-_xYz9Qw/model')).toEqual({ organization: null, rest: '#/aB3-_xYz9Qw/model' });
    expect(routeSelection('#/stage-labs/aB3-_xYz9Qw/model')).toEqual({ kind: 'model', project: 'aB3-_xYz9Qw' });
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeHash({ kind: 'members' })).toBe('#/stage-labs/members');
    routeSelection(`#/${TEST_ORGANIZATION}/members`);
    expect(routeHash({ kind: 'members' })).toBe('#/stage-labs/members');
    routeSelection('#/other-org/members');
    expect(routeHash({ kind: 'members' })).toBe('#/other-org/members');
    routeSelection('#/settings');
  });

  test('an agent with a known slug is addressed by it, and an unknown id or a slug passes through as given', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    rememberAgents([{ id: 'aB3-_xYz9Qw', slug: 'tony' }, { id: 'zz9-_xYz9Qw', slug: null }]);
    expect(routeHash({ kind: 'model', project: 'aB3-_xYz9Qw' })).toBe('#/stage-labs/tony/model');
    expect(routeHash({ kind: 'home', project: 'zz9-_xYz9Qw' })).toBe('#/stage-labs/zz9-_xYz9Qw');
    expect(routeSelection('#/stage-labs/tony/channels')).toEqual({ kind: 'chats', project: 'tony' });
    forgetAgents();
    expect(routeHash({ kind: 'model', project: 'aB3-_xYz9Qw' })).toBe('#/stage-labs/aB3-_xYz9Qw/model');
    routeSelection('#/settings');
  });
});

describe('the agent tabs have their own addresses, and the old ones lead to them', () => {
  test('Chats and Tools round-trip, with and without an organization in front', () => {
    expect(routeSelection('#/aB3-_xYz9Qw/chats')).toEqual({ kind: 'chats', project: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/aB3-_xYz9Qw/tools')).toEqual({ kind: 'tools', project: 'aB3-_xYz9Qw' });
    expect(routeSelection('#/stage-labs/tony/chats')).toEqual({ kind: 'chats', project: 'tony' });
    expect(routeSelection('#/stage-labs/tony/tools')).toEqual({ kind: 'tools', project: 'tony' });
    expect(splitOrganization('#/tony/chats').organization).toBeNull();
    expect(splitOrganization('#/tony/tools').organization).toBeNull();
  });

  test('the old Channels and Connectors addresses open the tab, and the address is rewritten to it', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const rewritten = (hash: string): string => routeHash(routeSelection(hash));
    expect(rewritten('#/stage-labs/tony/channels')).toBe('#/stage-labs/tony/chats');
    expect(rewritten('#/tony/channels')).toBe('#/stage-labs/tony/chats');
    expect(rewritten('#/stage-labs/tony/connectors')).toBe('#/stage-labs/tony/tools');
    expect(rewritten('#/stage-labs/tony/connector/aB3-_xYz9Qw')).toBe('#/stage-labs/tony/connector/aB3-_xYz9Qw');
    expect(routeSelection('#/stage-labs/tony/connector/aB3-_xYz9Qw')).toEqual({ kind: 'tools', project: 'tony', connector: 'aB3-_xYz9Qw' });
    expect(rewritten('#/stage-labs/tony/channel/a1')).toBe('#/stage-labs/tony/channel/a1');
    expect(rewritten('#/stage-labs/tony/settings')).toBe('#/stage-labs/tony/settings');
    routeSelection('#/settings');
  });
});

describe('an approval link opens that approval on its agent', () => {
  const agent = 'aB3-_xYz9Qw';

  test('the link the box and mcp.metro.box post opens the approval page, and the fallbacks open the agent list or nothing in particular', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const link = approvalLink(APP_ORIGIN, { owner: TEST_ORGANIZATION, agent }, 'jkmnp');
    expect(link).toStartWith('https://metro.box/#/');
    expect(routeSelection(new URL(link).hash)).toEqual({ kind: 'approval', project: agent, id: 'jkmnp' });
    expect(splitOrganization(new URL(link).hash)?.organization).toBe(TEST_ORGANIZATION);
    const fallback = new URL(approvalLink(APP_ORIGIN, { owner: TEST_ORGANIZATION, agent: null }, 'jkmnp')).hash;
    expect(fallback).toBe(`#/${TEST_ORGANIZATION}/agents`);
    expect(routeSelection(fallback)).toEqual({ kind: 'servers' });
    expect(approvalLink(APP_ORIGIN, { owner: null, agent: null }, 'jkmnp')).toBe('https://metro.box');
  });

  test('a link with the slugs opens the approval from the same organization, another one, or signed out, and a slug the page could misread is an id', () => {
    const named = (agentSlug: string): string => new URL(approvalLink(APP_ORIGIN, { owner: TEST_ORGANIZATION, agent, ownerSlug: 'emma-labs', agentSlug }, 'jkmnp')).hash;
    expect(named('emma')).toBe('#/emma-labs/emma/approvals/jkmnp');
    for (const slug of ['emma-labs', 'stage-labs']) {
      storeAccount({ ...installTestAccount(), organizationSlug: slug });
      expect(splitOrganization(named('emma')).organization).toBe('emma-labs');
      expect(routeSelection(named('emma'))).toEqual({ kind: 'approval', project: 'emma', id: 'jkmnp' });
      expect(named('server')).toBe(`#/emma-labs/${agent}/approvals/jkmnp`);
      expect(splitOrganization(named('server')).organization).toBe('emma-labs');
      expect(routeSelection(named('server'))).toEqual({ kind: 'approval', project: agent, id: 'jkmnp' });
    }
    clearAccount();
    expect(splitOrganization(named('emma')).organization).toBe('emma-labs');
    routeSelection('#/settings');
  });

  test('the link posted in chat parses with an organization id or slug and an agent id or slug, and round-trips', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const cases: [string, Selection][] = [
      ['#/stage-labs/emma/approvals/abcde', { kind: 'approval', project: 'emma', id: 'abcde' }],
      [`#/stage-labs/${agent}/approvals/xyzkm`, { kind: 'approval', project: agent, id: 'xyzkm' }],
      [`#/${TEST_ORGANIZATION}/emma/approvals/abcde`, { kind: 'approval', project: 'emma', id: 'abcde' }],
      ['#/org_01ABCDEFGHIJKLMNOPQRSTUVWX/emma/approvals/mnopq', { kind: 'approval', project: 'emma', id: 'mnopq' }],
      ['#/other-org/emma/approvals/abcde', { kind: 'approval', project: 'emma', id: 'abcde' }],
      ['#/emma/approvals/abcde', { kind: 'approval', project: 'emma', id: 'abcde' }],
    ];
    for (const [hash, selection] of cases) expect(routeSelection(hash)).toEqual(selection);
    expect(routedOrganization()).toBeNull();
    expect(routeHash({ kind: 'approval', project: 'emma', id: 'abcde' })).toBe('#/stage-labs/emma/approvals/abcde');
    rememberAgents([{ id: agent, slug: 'emma' }]);
    expect(routeHash({ kind: 'approval', project: agent, id: 'abcde' })).toBe('#/stage-labs/emma/approvals/abcde');
    forgetAgents();
    expect(routeHash({ kind: 'approval', project: agent, id: 'abcde' })).toBe(`#/stage-labs/${agent}/approvals/abcde`);
    const trips: Selection[] = [{ kind: 'approval', project: 'emma', id: 'qrstu' }, { kind: 'approval', project: agent, id: 'abcde' }];
    for (const selection of trips) expect(routeSelection(routeHash(selection))).toEqual(selection);
    routeSelection('#/other-org/emma/approvals/abcde');
    expect(routedOrganization()).toBe('other-org');
    expect(routeHash({ kind: 'approval', project: 'emma', id: 'abcde' })).toBe('#/other-org/emma/approvals/abcde');
    routeSelection('#/settings');
  });

  test('only a 5-letter approval id from the approval alphabet makes an approval address', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    for (const bad of ['abcdl', 'ABCDE', 'abcd', 'abcdef', 'abc1e', 'abcde/', 'abcde?x=1', '', 'ab%20de'])
      expect(routeSelection(`#/stage-labs/emma/approvals/${bad}`)).toEqual({ kind: 'none' });
    expect(routeSelection('#/stage-labs/emma/approvals')).toEqual({ kind: 'none' });
    expect(routeSelection('#/stage-labs/emma/approval/abcde')).toEqual({ kind: 'none' });
    routeSelection('#/settings');
  });

  test('the alphabet is the one the daemon and mcp.metro.box give approval ids', () => {
    for (const id of ['abcde', 'zzzzz', 'kkkkm', 'abcdl', 'ABCDE', 'abcd', 'abcdef', 'a1cde', 'lllll'])
      expect(isApprovalId(id)).toBe(APPROVAL_ID_RE.test(id));
  });
});

describe('a connector link the daemon builds without an organization or an agent', () => {
  test('opens that connector on the agent this device used last, not a "not a member" page', () => {
    configurePlatform({ kv: memoryKeyValue({ 'metro.server': 'agent000001' }) });
    expect(splitOrganization('#/connector/conn0000001').organization).toBeNull();
    expect(routeSelection('#/connector/conn0000001')).toEqual({ kind: 'tools', project: 'agent000001', connector: 'conn0000001' });
    expect(routeSelection('#/connectors')).toEqual({ kind: 'tools', project: 'agent000001' });
    configurePlatform({ kv: memoryKeyValue() });
    expect(routeSelection('#/connector/conn0000001')).toEqual({ kind: 'none' });
  });
});

describe('the organization Scheduled page has its own address', () => {
  test('it round-trips under the organization, and an agent keeps its own Scheduled tab', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeSelection('#/stage-labs/scheduled')).toEqual({ kind: 'org-scheduled' });
    expect(routeHash({ kind: 'org-scheduled' })).toBe('#/stage-labs/scheduled');
    expect(routeSelection('#/stage-labs/emma/scheduled')).toEqual({ kind: 'scheduled', project: 'emma' });
    expect(routeSelection('#/stage-labs/emma/scheduled/cron-agent:0123abcd')).toEqual({ kind: 'scheduled-job', project: 'emma', id: 'cron-agent:0123abcd' });
    routeSelection('#/settings');
  });

  test('without an organization segment the address still reads, and scheduled is never an organization', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: null });
    expect(routeSelection('#/scheduled')).toEqual({ kind: 'org-scheduled' });
    expect(routeHash({ kind: 'org-scheduled' })).toBe(`#/${TEST_ORGANIZATION}/scheduled`);
  });

  test('a routine Metro keeps has its page, its edit page and the new page under Scheduled', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const pages: [Selection, string][] = [
      [{ kind: 'org-routine-new' }, '#/stage-labs/scheduled/new'],
      [{ kind: 'org-routine-new', agent: 'agent000001' }, '#/stage-labs/scheduled/new/agent000001'],
      [{ kind: 'org-routine', id: 'rtn00000001' }, '#/stage-labs/scheduled/rtn00000001'],
      [{ kind: 'org-routine', id: 'rtn00000001', edit: true }, '#/stage-labs/scheduled/rtn00000001/edit'],
    ];
    for (const [selection, hash] of pages) {
      expect(routeHash(selection)).toBe(hash);
      expect(routeSelection(hash)).toEqual(selection);
    }
    expect(routeSelection('#/stage-labs/scheduled/short')).toEqual({ kind: 'none' });
    expect(routeSelection('#/stage-labs/scheduled/rtn00000001/other')).toEqual({ kind: 'none' });
    expect(routeSelection('#/stage-labs/emma/scheduled/rtn00000001')).toEqual({ kind: 'scheduled-job', project: 'emma', id: 'rtn00000001' });
    routeSelection('#/settings');
  });
});

describe('the organization skills have their own addresses', () => {
  const id = 'aB3-_xYz9Qw';

  test('the list, one skill, an old revision, the GitHub sources and the copy round-trip under the organization', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const cases: [string, Selection][] = [
      ['#/stage-labs/skills', { kind: 'org-skills' }],
      [`#/stage-labs/skills/${id}`, { kind: 'org-skill', id }],
      [`#/stage-labs/skills/${id}/revisions/3`, { kind: 'org-skill-revision', id, revision: 3 }],
      ['#/stage-labs/skills/sources', { kind: 'org-skill-sources' }],
      ['#/stage-labs/skills/sources/new', { kind: 'org-skill-source-new' }],
      ['#/stage-labs/skills/copy', { kind: 'org-skills-copy' }],
    ];
    for (const [hash, selection] of cases) {
      expect(routeSelection(hash)).toEqual(selection);
      expect(routeHash(selection)).toBe(hash);
    }
    expect(routeSelection(`#/${TEST_ORGANIZATION}/skills/${id}`)).toEqual({ kind: 'org-skill', id });
    routeSelection('#/settings');
  });

  test('without an organization segment the addresses still read, and an id is the organization', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: null });
    expect(routeSelection('#/skills')).toEqual({ kind: 'org-skills' });
    expect(routeSelection(`#/skills/${id}/revisions/12`)).toEqual({ kind: 'org-skill-revision', id, revision: 12 });
    expect(routeHash({ kind: 'org-skills' })).toBe(`#/${TEST_ORGANIZATION}/skills`);
    expect(routeHash({ kind: 'org-skill', id })).toBe(`#/${TEST_ORGANIZATION}/skills/${id}`);
    expect(routeSelection(routeHash({ kind: 'org-skill-revision', id, revision: 7 }))).toEqual({ kind: 'org-skill-revision', id, revision: 7 });
  });

  test('what is not a skill address', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    for (const bad of ['skills/short', `skills/${id}/revisions/0`, `skills/${id}/revisions/01`, `skills/${id}/revisions/x`, `skills/${id}/revisions`, `skills/${id}/files`, 'skills/sources/other', 'skills/'])
      expect(routeSelection(`#/stage-labs/${bad}`).kind).toBe('none');
    routeSelection('#/settings');
  });

  test('an agent keeps its own Skills page, and skills is never an agent or an organization slug', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeSelection(`#/stage-labs/${id}/skills`)).toEqual({ kind: 'skills', project: id });
    for (const old of ['skills/github', 'skill/user%3Awrite-as-less', 'skill/github:team-example']) expect(routeSelection(`#/stage-labs/${id}/${old}`)).toEqual({ kind: 'skills', project: id });
    expect(routeSelection('#/emma/skills')).toEqual({ kind: 'skills', project: 'emma' });
    rememberAgents([{ id, slug: 'skills' }]);
    expect(routeHash({ kind: 'home', project: id })).toBe(`#/stage-labs/${id}`);
    forgetAgents();
    expect(routedSegment('#/skills')).toBeNull();
    routeSelection('#/settings');
  });
});

describe('the organization memory has its own address', () => {
  const id = 'aB3-_xYz9Qw';

  test('#/<org>/memory is the organization page, and an agent keeps its own Memory under its segment', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    expect(routeSelection('#/stage-labs/memory')).toEqual({ kind: 'org-memory' });
    expect(routeHash({ kind: 'org-memory' })).toBe('#/stage-labs/memory');
    expect(routeSelection(`#/${TEST_ORGANIZATION}/memory`)).toEqual({ kind: 'org-memory' });
    expect(routeSelection('#/memory')).toEqual({ kind: 'org-memory' });
    expect(routeSelection(`#/stage-labs/${id}/memory`)).toEqual({ kind: 'memory', project: id, claudeProject: null, file: null });
    expect(routeSelection(`#/stage-labs/${id}/memory/notes/people/less.md`)).toEqual({ kind: 'memory', project: id, claudeProject: 'notes', file: 'people/less.md' });
    expect(routeSelection('#/emma/memory')).toEqual({ kind: 'memory', project: 'emma', claudeProject: null, file: null });
    for (const bad of ['memory/', 'memory/notes', 'memory/notes/a.md']) expect(routeSelection(`#/stage-labs/${bad}`).kind).toBe('none');
    routeSelection('#/settings');
  });

  test('a collection has its page under the organization, with its folders, notes and a new note, and an old shared link still opens it', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage-labs' });
    const pages: [string, Selection][] = [
      [`memory/collections/${id}`, { kind: 'org-memory-store', id, file: null }],
      [`memory/collections/${id}/notes/people`, { kind: 'org-memory-store', id, file: 'people' }],
      [`memory/collections/${id}/notes/people/less.md`, { kind: 'org-memory-store', id, file: 'people/less.md' }],
      [`memory/collections/${id}/new`, { kind: 'org-memory-note-new', id }],
    ];
    for (const [path, selection] of pages) {
      expect(routeSelection(`#/stage-labs/${path}`)).toEqual(selection);
      expect(routeSelection(`#/${TEST_ORGANIZATION}/${path}`)).toEqual(selection);
      expect(routeSelection(`#/${path}`)).toEqual(selection);
      expect(routeHash(selection)).toBe(`#/stage-labs/${path}`);
      expect(routeSelection(`#/stage-labs/${path.replace('collections', 'shared')}`)).toEqual(selection);
    }
    expect(routeSelection(`#/stage-labs/memory/collections/${id}/notes`)).toEqual({ kind: 'org-memory-store', id, file: null });
    for (const bad of ['memory/collections', `memory/collections/${id}/`, 'memory/collections/short', `memory/collections/${id}/notes/a b.md`, `memory/collections/${id}/edit`, `memory/collection/${id}`, 'memory/shared'])
      expect(routeSelection(`#/stage-labs/${bad}`).kind).toBe('none');
    expect(routeSelection(`#/stage-labs/${id}/memory/shared/people.md`)).toEqual({ kind: 'memory', project: id, claudeProject: 'shared', file: 'people.md' });
    routeSelection('#/settings');
  });
});

describe('an address into another of my organizations', () => {
  test('opens that organization even when its page shares a name with an agent page', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage' });
    for (const page of ['skills', 'skills/sources', 'connectors']) expect(splitOrganization(`#/anderra/${page}`)).toEqual({ organization: null, rest: `#/anderra/${page}` });
    rememberOrganizations(['stage', 'anderra', null]);
    for (const page of ['skills', 'skills/sources', 'connectors']) expect(splitOrganization(`#/anderra/${page}`)).toEqual({ organization: 'anderra', rest: `#/${page}` });
    expect(splitOrganization('#/anderra/andy/approvals/abcde')).toEqual({ organization: 'anderra', rest: '#/andy/approvals/abcde' });
  });

  test('a slug that is none of my organizations stays an agent of the current one', () => {
    storeAccount({ ...installTestAccount(), organizationSlug: 'stage' });
    rememberOrganizations(['stage', 'anderra']);
    expect(splitOrganization('#/emma/skills')).toEqual({ organization: null, rest: '#/emma/skills' });
    expect(routeSelection('#/stage/emma/skills')).toEqual({ kind: 'skills', project: 'emma' });
  });

  test('the slugs are kept for a new tab, only valid ones, and a sign-out forgets them', () => {
    rememberOrganizations(['anderra', 'mci', 'Not A Slug', 'skills', null, 'anderra']);
    expect(JSON.parse(readItem('metro.organizations') ?? '[]')).toEqual(['anderra', 'mci']);
    clearAccount();
    expect(readItem('metro.organizations')).toBeNull();
    expect(splitOrganization('#/anderra/skills')).toEqual({ organization: null, rest: '#/anderra/skills' });
  });
});

describe('machines have addresses of their own', () => {
  const machine = 'aB3-_xYz9Qw';

  test('the list, a machine and each of its tabs round-trip', () => {
    installTestAccount();
    const cases: Selection[] = [
      { kind: 'machines' },
      { kind: 'machine', id: machine },
      { kind: 'machine', id: machine, tab: 'access' },
      { kind: 'machine', id: machine, tab: 'settings' },
      { kind: 'machine', id: machine, tab: 'files', path: '' },
      { kind: 'machine', id: machine, tab: 'files', path: 'work/my notes/a#b.md' },
    ];
    for (const selection of cases) expect(routeSelection(routeHash(selection))).toEqual(selection);
    expect(routeHash({ kind: 'machine', id: machine, tab: 'files', path: 'work/my notes/a#b.md' })).toBe(`#/${TEST_ORGANIZATION}/machines/${machine}/files/work/my%20notes/a%23b.md`);
    expect(routeHash({ kind: 'machines' })).toBe(`#/${TEST_ORGANIZATION}/machines`);
  });

  test('machines is never an agent, and an unknown tab or a bad id opens nothing of a machine', () => {
    installTestAccount();
    expect(routeSelection(`#/${TEST_ORGANIZATION}/machines/settings`)).toEqual({ kind: 'machine', id: 'settings' });
    for (const bad of [`machines/${machine}/unknown`, `machines/${machine}/insights/more`, 'machines/a', 'machines/a%2Fb', 'machines/'])
      expect(routeSelection(`#/${TEST_ORGANIZATION}/${bad}`)).toEqual({ kind: 'none' });
    expect(routeSelection(`#/${TEST_ORGANIZATION}/machines/${machine}/files/%E0%A4%A`)).toEqual({ kind: 'machine', id: machine, tab: 'files', path: '' });
  });

  test('the old Insights and launch log tabs open the Overview of the machine', () => {
    installTestAccount();
    expect(routeSelection(`#/${TEST_ORGANIZATION}/machines/${machine}/insights`)).toEqual({ kind: 'machine', id: machine });
    expect(routeSelection(`#/${TEST_ORGANIZATION}/machines/${machine}/launch-log`)).toEqual({ kind: 'machine', id: machine });
  });

  test("an agent's old server, files and launch log addresses open its machine", () => {
    installTestAccount();
    expect(routeSelection(`#/${TEST_ORGANIZATION}/emma/server`)).toEqual({ kind: 'machine', id: 'emma' });
    expect(routeSelection(`#/${TEST_ORGANIZATION}/emma/launch-log`)).toEqual({ kind: 'machine', id: 'emma' });
    expect(routeSelection(`#/${TEST_ORGANIZATION}/emma/files`)).toEqual({ kind: 'machine', id: 'emma', tab: 'files', path: '' });
    expect(routeSelection(`#/${TEST_ORGANIZATION}/emma/files/work/my%20notes`)).toEqual({ kind: 'machine', id: 'emma', tab: 'files', path: 'work/my notes' });
    expect(routedSegment(`#/${TEST_ORGANIZATION}/machines/${machine}`)).toBeNull();
  });
});
