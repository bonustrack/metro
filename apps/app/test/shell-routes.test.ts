import { describe, expect, test } from 'bun:test';
import { routeHash, routeSelection } from '@metro-labs/client/route';
import type { Selection } from '@metro-labs/client/selection';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { AGENT_TABS, agentPageOf, agentTabOf, isDeepPage, isPageRoot, shallowPages, type AgentTabId } from '../src/lib/agent-tabs.ts';
import { isPhonePane, phoneBackLabel, phoneBackOf, phoneTabOf, railTabOf, SETTINGS_SECTIONS, SHELL_SECTIONS, shellSectionOf } from '../src/lib/shell-sections.ts';
import { isFocusPage } from '../src/lib/focus-pages.ts';

const AGENT = 'aB3-_xYz9Qw';

const AGENT_PAGES: [string, AgentTabId, string | null][] = [
  ['', 'home', null],
  ['/chats', 'chats', 'Channels'],
  ['/channel/a1', 'chats', 'Channel'],
  ['/channel/a1/write', 'chats', 'Channel'],
  ['/channel/a1/exceptions/typing', 'chats', 'Channel'],
  ['/voice', 'chats', 'Channels'],
  ['/sessions', 'chats', 'Conversations'],
  ['/memory', 'memory', 'Notes'],
  ['/skills', 'memory', 'Skills'],
  ['/skill/user%3Ax', 'memory', 'Skills'],
  ['/tools', 'tools', 'Connectors'],
  ['/scheduled', 'scheduled', 'Scheduled'],
  ['/scheduled/cron-agent%3A1', 'scheduled', 'Routine'],
  ['/access', 'access', 'Access'],
  ['/settings', 'settings', 'Settings'],
  ['/model', 'settings', 'Gateway'],
  ['/harness', 'settings', 'Agent SDK setup'],
  ['/terminal', 'settings', 'Terminal'],
  ['/run', 'home', 'Right now'],
  ['/run/event/e04bd134128bfb68', 'home', 'Right now'],
  ['/approvals/abcde', 'home', 'Approval'],
  ['/chats/add', 'chats', 'Add channel'],
  ['/chats/add/telegram-bot', 'chats', 'Add channel'],
  ['/skills/github', 'memory', 'Skills'],
  ['/profile', 'settings', 'Profile'],
  ['/backup', 'settings', 'Backup'],
];

describe('every page of an agent has a place under one of its seven tabs', () => {
  test('each address opens the tab and the page it belongs to', () => {
    for (const [suffix, tab, page] of AGENT_PAGES) {
      const selection = routeSelection(`#/${AGENT}${suffix}`);
      expect(agentTabOf(selection.kind).id).toBe(tab);
      expect(agentPageOf(selection.kind)?.label ?? null).toBe(page);
    }
  });

  test('the Channels and Connectors addresses land on the Channels and Connectors tabs', () => {
    for (const [old, tab, page] of [['/channels', 'chats', 'Channels'], ['/connectors', 'tools', 'Connectors']] as const) {
      const selection = routeSelection(`#/${AGENT}${old}`);
      expect(agentTabOf(selection.kind).id).toBe(tab);
      expect(agentPageOf(selection.kind)?.label).toBe(page);
      expect(routeHash(selection)).toEndWith(`/${AGENT}/${tab}`);
    }
  });

  test('an old link to one connector opens on the Connectors tab, Scheduled on its own tab', () => {
    const connector = routeSelection(`#/${AGENT}/connector/${AGENT}`);
    expect(connector).toEqual({ kind: 'tools', project: AGENT, connector: AGENT });
    expect(agentTabOf(connector.kind).id).toBe('tools');
    expect(routeHash(connector)).toEndWith(`/${AGENT}/connector/${AGENT}`);
    expect(agentTabOf(routeSelection(`#/${AGENT}/scheduled`).kind).id).toBe('scheduled');
    expect(routeHash(routeSelection(`#/${AGENT}/scheduled`))).toEndWith(`/${AGENT}/scheduled`);
    expect(routeSelection(`#/${AGENT}/scheduled/timer%3Amemory-daily.timer`)).toEqual({ kind: 'scheduled-job', project: AGENT, id: 'timer:memory-daily.timer' });
  });

  test('a tab opens its first page, and only that first page hides its own title', () => {
    for (const tab of AGENT_TABS) {
      const target = tab.target(AGENT);
      expect(agentTabOf(target.kind).id).toBe(tab.id);
      const first = shallowPages(tab)[0];
      if (first !== undefined) expect(first.target(AGENT)).toEqual(target);
    }
    expect(isPageRoot({ kind: 'chats', project: AGENT })).toBe(true);
    expect(isPageRoot({ kind: 'station', project: AGENT, accountId: 'a1' })).toBe(false);
    expect(isPageRoot({ kind: 'skills', project: AGENT })).toBe(true);
    expect(isPageRoot({ kind: 'home', project: AGENT })).toBe(false);
    expect(isPageRoot({ kind: 'run', project: AGENT })).toBe(false);
    expect(isPageRoot({ kind: 'approval', project: AGENT, id: 'abcde' })).toBe(false);
    expect(isPageRoot({ kind: 'servers' })).toBe(false);
  });

  test('each tab shows one page switch at most, and only Memory has more than one page', () => {
    const shown = Object.fromEntries(AGENT_TABS.map((tab) => [tab.id, shallowPages(tab).map((page) => page.label)]));
    expect(shown).toEqual({ home: [], chats: ['Channels'], memory: ['Notes', 'Skills'], tools: ['Connectors'], scheduled: ['Scheduled'], access: ['Access'], settings: ['Settings'] });
  });

  test('deeper pages open with crumbs and a title instead of the agent header', () => {
    const deep: Selection[] = [
      { kind: 'station', project: AGENT, accountId: 'a1', rule: 'write' },
      { kind: 'sessions', project: AGENT, claudeProject: null, id: null },
      { kind: 'memory', project: AGENT, claudeProject: 'p', file: 'people/less.md' },
      { kind: 'scheduled-job', project: AGENT, id: 'cron-agent:1' },
      { kind: 'model', project: AGENT },
      { kind: 'claude', project: AGENT },
      { kind: 'run', project: AGENT },
      { kind: 'run', project: AGENT, view: 'worker', id: 'task-1' },
      { kind: 'approval', project: AGENT, id: 'abcde' },
      { kind: 'backup', project: AGENT },
      { kind: 'agent-profile', project: AGENT },
      { kind: 'add-chat', project: AGENT },
      { kind: 'tools', project: AGENT, connector: AGENT },
    ];
    for (const selection of deep) expect(isDeepPage(selection)).toBe(true);
    const shallow: Selection[] = [
      { kind: 'home', project: AGENT },
      { kind: 'chats', project: AGENT },
      { kind: 'memory', project: AGENT, claudeProject: null, file: null },
      { kind: 'memory', project: AGENT, claudeProject: 'p', file: 'people' },
      { kind: 'skills', project: AGENT },
      { kind: 'tools', project: AGENT },
      { kind: 'scheduled', project: AGENT },
      { kind: 'agent-access', project: AGENT },
      { kind: 'agent-settings', project: AGENT },
      { kind: 'servers' },
    ];
    for (const selection of shallow) expect(isDeepPage(selection)).toBe(false);
  });

  test('the seven tabs come in the order of the design', () => {
    expect(AGENT_TABS.map((tab) => tab.label)).toEqual(['Home', 'Channels', 'Memory', 'Connectors', 'Scheduled', 'Access', 'Settings']);
  });
});

describe('the shell knows its section and what a phone shows', () => {
  test('agent pages belong to Contacts, organization pages to their own section', () => {
    expect(shellSectionOf({ kind: 'servers' })).toBe('agents');
    expect(shellSectionOf({ kind: 'model', project: AGENT })).toBe('agents');
    expect(shellSectionOf({ kind: 'org-connector', id: AGENT })).toBe('connectors');
    expect(shellSectionOf({ kind: 'org-models' })).toBe('models');
    expect(shellSectionOf({ kind: 'members' })).toBe('organization');
    expect(shellSectionOf({ kind: 'settings' })).toBeNull();
  });

  test('on a phone the chats and the settings list fill the screen, a section goes back to Settings, and a pushed page to its list', () => {
    for (const pane of [{ kind: 'chat-home' }, { kind: 'none' }, { kind: 'menu' }] as const) {
      expect(isPhonePane(pane)).toBe(true);
      expect(phoneBackOf(pane)).toBeNull();
    }
    const roots: Selection[] = [{ kind: 'machines' }, { kind: 'org-connectors' }, { kind: 'org-skills' }, { kind: 'org-memory' }, { kind: 'org-models' }, { kind: 'organization' }];
    for (const root of roots) {
      expect(isPhonePane(root)).toBe(false);
      expect(phoneBackOf(root)).toEqual({ kind: 'menu' });
    }
    expect(phoneBackLabel({ kind: 'menu' }, [])).toBe('Settings');
    expect(phoneBackOf({ kind: 'chat', id: AGENT })).toBeNull();
    expect(phoneBackOf({ kind: 'chat-new' })).toEqual({ kind: 'chat-home' });
    expect(phoneBackOf({ kind: 'home', project: AGENT })).toEqual({ kind: 'servers' });
    expect(phoneBackOf({ kind: 'org-connector', id: AGENT })).toEqual({ kind: 'org-connectors' });
    expect(phoneBackOf({ kind: 'org-connector', id: AGENT, tab: 'settings' })).toEqual({ kind: 'org-connectors' });
    expect(phoneBackOf({ kind: 'org-connector', id: AGENT, tab: 'agents', agent: AGENT })).toBeNull();
    expect(phoneBackOf({ kind: 'org-route' })).toEqual({ kind: 'org-models' });
    expect(phoneBackOf({ kind: 'org-model', id: AGENT })).toEqual({ kind: 'org-models' });
    expect(shellSectionOf({ kind: 'org-model', id: AGENT })).toBe('models');
  });

  test('a phone has a footer of four tabs on the chats, the agents, the settings and the account, and on no page under them', () => {
    expect(phoneTabOf({ kind: 'chat-home' })).toBe('chats');
    expect(phoneTabOf({ kind: 'none' })).toBe('chats');
    expect(phoneTabOf({ kind: 'servers' })).toBe('agents');
    expect(phoneTabOf({ kind: 'menu' })).toBe('settings');
    expect(phoneTabOf({ kind: 'settings' })).toBe('account');
    for (const root of [{ kind: 'servers' }, { kind: 'settings' }] as const) {
      expect(isPhonePane(root)).toBe(false);
      expect(phoneBackOf(root)).toBeNull();
    }
    const pages: Selection[] = [{ kind: 'chat', id: AGENT }, { kind: 'chat-new' }, { kind: 'org-scheduled' }, { kind: 'home', project: AGENT }, { kind: 'org-connectors' }, { kind: 'access' }];
    for (const page of pages) expect(phoneTabOf(page)).toBeNull();
    expect(phoneBackLabel({ kind: 'settings' }, [])).toBe('Account');
  });

  test('the live activity sits under Connectors, and a phone goes back to the connectors list from it', () => {
    expect(shellSectionOf({ kind: 'activity' })).toBe('connectors');
    expect(phoneBackOf({ kind: 'activity' })).toEqual({ kind: 'org-connectors' });
  });

  test('the activity of one agent goes back to that agent on a phone, named after it', () => {
    const one: Selection = { kind: 'activity', agent: AGENT };
    expect(shellSectionOf(one)).toBe('connectors');
    const back: Selection = { kind: 'home', project: AGENT };
    expect(phoneBackOf(one)).toEqual(back);
    const emma = { id: AGENT, host: 'metro-emma.ts.net', name: 'Emma', addedAt: '', avatar: null, slug: null };
    expect(phoneBackLabel(back, [emma])).toBe('Emma');
    expect(phoneBackLabel(back, [{ ...emma, name: null }])).toBe('metro-emma.ts.net');
    expect(phoneBackLabel(back, undefined)).toBe('Back');
    expect(phoneBackLabel({ kind: 'servers' }, [emma])).toBe('Contacts');
    expect(phoneBackLabel({ kind: 'org-model', id: AGENT }, [emma])).toBe('Back');
  });

  test('the operator pages draw their own back link on a phone', () => {
    const pages: Selection[] = [{ kind: 'admin' }, { kind: 'admin-agents' }, { kind: 'admin-users' }, { kind: 'admin-user', id: 'user_1' }, { kind: 'admin-organization', id: 'org_1' }];
    for (const page of pages) {
      expect(phoneBackOf(page)).toBeNull();
      expect(shellSectionOf(page)).toBeNull();
    }
  });
});

describe('setup flows and an approval open full screen, like the launch', () => {
  test('adding a chat, a connector or a model account, and an approval, are focus pages, and nothing else is', () => {
    const focus: Selection[] = [
      { kind: 'add-chat', project: AGENT },
      { kind: 'add-chat', project: AGENT, station: 'xmtp' },
      { kind: 'approval', project: AGENT, id: 'abcde' },
      { kind: 'org-model-add' },
      { kind: 'org-model-add', provider: 'codex' },
      { kind: 'org-model-sign-in', id: AGENT },
      { kind: 'org-connector-new' },
    ];
    for (const selection of focus) expect(isFocusPage(selection)).toBe(true);
    const shell: Selection[] = [{ kind: 'home', project: AGENT }, { kind: 'chats', project: AGENT }, { kind: 'backup', project: AGENT }, { kind: 'run', project: AGENT, view: 'session' }, { kind: 'org-models' }, { kind: 'organization' }, { kind: 'launch' }];
    for (const selection of shell) expect(isFocusPage(selection)).toBe(false);
  });

  test('a focus page belongs to its section and goes back to where it was opened from', () => {
    expect(shellSectionOf({ kind: 'org-model-add' })).toBe('models');
    expect(shellSectionOf({ kind: 'org-connector-new' })).toBe('connectors');
    expect(phoneBackOf({ kind: 'org-model-add', provider: 'codex' })).toEqual({ kind: 'org-models' });
    expect(phoneBackOf({ kind: 'org-model-sign-in', id: AGENT })).toEqual({ kind: 'org-model', id: AGENT });
  });

  test('a role page lives in the shell under Organization, and a phone goes back there', () => {
    const page: Selection = { kind: 'org-role', id: 'role_01JSALES0000000000000000AB' };
    expect(shellSectionOf(page)).toBe('organization');
    expect(isFocusPage(page)).toBe(false);
    expect(phoneBackOf(page)).toEqual({ kind: 'organization' });
    expect(phoneBackLabel({ kind: 'organization' }, [])).toBe('Organization');
  });
});

describe('the organization skills are a section of their own', () => {
  test('Skills comes right after Connectors, and every skill page belongs to it', () => {
    expect(SHELL_SECTIONS.map((section) => section.id)).toEqual(['chats', 'agents', 'machines', 'connectors', 'skills', 'memory', 'models', 'organization', 'whats-new', 'about']);
    const pages: Selection[] = [{ kind: 'org-skills' }, { kind: 'org-skill', id: AGENT }, { kind: 'org-skill-revision', id: AGENT, revision: 2 }, { kind: 'org-skill-sources' }, { kind: 'org-skill-source-new' }, { kind: 'org-skills-copy' }];
    for (const page of pages) expect(shellSectionOf(page)).toBe('skills');
    expect(shellSectionOf({ kind: 'skills', project: AGENT })).toBe('agents');
  });

  test('the Settings list holds every section but Chats, Skills and Memory included', () => {
    expect(SETTINGS_SECTIONS.map((section) => section.id)).toEqual(['agents', 'machines', 'connectors', 'skills', 'memory', 'models', 'organization', 'whats-new', 'about']);
    expect(phoneBackLabel({ kind: 'org-skills' }, [])).toBe('Skills');
    expect(phoneBackLabel({ kind: 'org-memory' }, [])).toBe('Memory');
  });

  test("the organization's Memory is its own section, and an agent's Memory stays under Contacts", () => {
    expect(shellSectionOf({ kind: 'org-memory' })).toBe('memory');
    expect(shellSectionOf({ kind: 'memory', project: AGENT, claudeProject: null, file: null })).toBe('agents');
    expect(isFocusPage({ kind: 'org-memory' })).toBe(false);
  });

  test('a skill and the sources go back to the list, an old revision draws its own crumbs', () => {
    expect(phoneBackOf({ kind: 'org-skill', id: AGENT })).toEqual({ kind: 'org-skills' });
    expect(phoneBackOf({ kind: 'org-skill-sources' })).toEqual({ kind: 'org-skills' });
    expect(phoneBackOf({ kind: 'org-skill-revision', id: AGENT, revision: 2 })).toBeNull();
  });

  test('adding a GitHub source and copying skills are focus pages, the other skill pages live in the shell', () => {
    expect(isFocusPage({ kind: 'org-skill-source-new' })).toBe(true);
    expect(isFocusPage({ kind: 'org-skills-copy' })).toBe(true);
    for (const page of [{ kind: 'org-skills' }, { kind: 'org-skill', id: AGENT }, { kind: 'org-skill-sources' }] as const) expect(isFocusPage(page)).toBe(false);
  });

  test('About opens from Settings, not an agent, and returns to Settings on the phone', () => {
    const page = { kind: 'about' } as const;
    expect(routeSelection('#/org_01FIXTUREORG00000/organization/about')).toEqual(page);
    expect(routeHash(page)).toEndWith('/organization/about');
    expect(shellSectionOf(page)).toBe('about');
    expect(phoneTabOf(page)).toBeNull();
    expect(phoneBackOf(page)).toEqual({ kind: 'menu' });
  });

});

test("What's new and All changes share one Settings row and go back to Settings on a phone", () => {
  for (const kind of ['whats-new', 'all-changes'] as const) {
    const page = { kind };
    expect(routeSelection(routeHash(page))).toEqual(page);
    expect(shellSectionOf(page)).toBe('whats-new');
    expect(phoneBackOf(page)).toEqual({ kind: 'menu' });
    expect(phoneTabOf(page)).toBeNull();
    expect(isFocusPage(page)).toBe(false);
  }
});

describe('machines are a section of their own', () => {
  test('the list and every tab of a machine belong to Machines, and a phone goes back to the list', () => {
    const pages: Selection[] = [{ kind: 'machines' }, { kind: 'machine', id: AGENT }, { kind: 'machine', id: AGENT, tab: 'files', path: 'work/a.md' }, { kind: 'machine', id: AGENT, tab: 'access' }];
    for (const page of pages) {
      expect(shellSectionOf(page)).toBe('machines');
      expect(isFocusPage(page)).toBe(false);
      expect(routeSelection(routeHash(page))).toEqual(page);
    }
    expect(phoneBackOf({ kind: 'machine', id: AGENT, tab: 'settings' })).toEqual({ kind: 'machines' });
    expect(phoneBackLabel({ kind: 'machines' }, [])).toBe('Machines');
  });

  test('the server pages an agent used to have open its machine, and none is an agent page any more', () => {
    for (const old of ['/server', '/launch-log']) {
      const selection = routeSelection(`#/${AGENT}${old}`);
      expect(selection).toEqual({ kind: 'machine', id: AGENT });
      expect(agentPageOf(selection.kind)).toBeUndefined();
    }
    expect(routeSelection(`#/${AGENT}/files/work/my%20notes`)).toEqual({ kind: 'machine', id: AGENT, tab: 'files', path: 'work/my notes' });
    expect(agentTabOf(routeSelection(`#/${AGENT}/terminal`).kind).id).toBe('settings');
  });
});

test('the rail lights Chats, Contacts or Settings on every page', () => {
  const tabs: [Selection, string][] = [
    [{ kind: 'chat-home' }, 'chats'], [{ kind: 'chat', id: AGENT }, 'chats'], [{ kind: 'org-scheduled' }, 'chats'],
    [{ kind: 'servers' }, 'agents'], [{ kind: 'model', project: AGENT }, 'agents'],
    [{ kind: 'machines' }, 'settings'], [{ kind: 'org-models' }, 'settings'], [{ kind: 'settings' }, 'settings'], [{ kind: 'admin' }, 'settings'],
  ];
  for (const [page, tab] of tabs) expect(railTabOf(page)).toBe(tab as ReturnType<typeof railTabOf>);
});
