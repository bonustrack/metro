import { describe, expect, test } from 'bun:test';
import { service, servicePlan, type RunAs, type ServiceDeps, type ServiceHost, serviceStopHint } from '../src/service.ts';

const linuxRoot: ServiceHost = {
  platform: 'linux',
  uid: 0,
  user: 'root',
  home: '/root',
  node: '/usr/bin/node',
  cli: '/usr/local/bin/metro',
  env: { PATH: '/usr/bin:/root/.bun/bin', HOME: '/root', METRO_WEBHOOK_PORT: '8421', SHELL: '/bin/bash', PWD: '/x' },
};
const linuxUser: ServiceHost = { ...linuxRoot, uid: 1000, user: 'less', home: '/home/less' };
const mac: ServiceHost = {
  platform: 'darwin',
  uid: 501,
  user: 'less',
  home: '/Users/less',
  node: '/opt/homebrew/bin/node',
  cli: '/Users/less/a & b/metro',
  env: { PATH: '/opt/homebrew/bin', HOME: '/Users/less' },
};

const METRO: RunAs = { name: 'metro', home: '/var/lib/metro' };
const VERSION = '0.1.0-beta.247';
const PUBLIC = ['--public-url', 'https://metro-abc123.agents.metro.box'];

interface Fake {
  deps: ServiceDeps;
  ran: string[];
  files: Map<string, string>;
  lines: string[];
}

function fake(host: ServiceHost, over: Partial<ServiceDeps> = {}): Fake {
  const ran: string[] = [];
  const files = new Map<string, string>();
  const lines: string[] = [];
  return {
    deps: {
      host,
      run: (command) => {
        ran.push(command.args.join(' '));
        return { status: 0 };
      },
      running: () => null,
      preflight: () => undefined,
      account: (name) => (name === 'metro' ? { name, home: '/var/lib/metro' } : null),
      version: VERSION,
      release: (version, trigger) => {
        ran.push(`root release ${version} ${trigger}`);
        return Promise.resolve();
      },
      mkdir: (dir) => {
        ran.push(`mkdir ${dir}`);
      },
      write: (file, content) => {
        files.set(file, content);
      },
      remove: (file) => {
        files.delete(file);
      },
      exists: (file) => files.has(file),
      out: (line) => {
        lines.push(line);
      },
      ...over,
    },
    ran,
    files,
    lines,
  };
}

describe('what metro service writes', () => {
  test('root on Linux gets a system unit that restarts always and carries only PATH, HOME and METRO_*', () => {
    const plan = servicePlan(linuxRoot, ['--port', '8421']);
    expect(plan.kind).toBe('systemd');
    expect(plan.file).toBe('/etc/systemd/system/metro.service');
    expect(plan.content).toContain('ExecStart=/usr/bin/node /usr/local/bin/metro serve --port 8421\n');
    expect(plan.content).toContain('Restart=always\nRestartSec=2\nOOMPolicy=continue\n');
    expect(plan.content).toContain('After=network-online.target\nWants=network-online.target\n');
    expect(plan.content).toContain('Environment=HOME=/root\nEnvironment=METRO_WEBHOOK_PORT=8421\nEnvironment=PATH=/usr/bin:/root/.bun/bin\n');
    expect(plan.content).not.toContain('SHELL');
    expect(plan.content).not.toContain('PWD');
    expect(plan.content).toContain('WantedBy=multi-user.target');
    expect(plan.install.map((c) => c.args.join(' '))).toEqual(['systemctl daemon-reload', 'systemctl enable --now metro']);
    expect(plan.uninstall.map((c) => c.args.join(' '))).toEqual(['systemctl disable --now metro']);
    expect(plan.status.args.join(' ')).toBe('systemctl is-active metro');
    expect(plan.hints[0]).toBe('Logs:  journalctl -u metro -f');
    expect(plan.hints[1]).toContain('never starts Claude Code; install it as its own user:  metro service install --user metro');
  });

  test('root installing for the metro user gets a system unit that runs as metro, from its own CLI, with nothing under /root', () => {
    const host = { ...linuxRoot, env: { ...linuxRoot.env, METRO_AGENTS_DIR: '/root/.metro/agents', METRO_RUNTIME_STORE: '/root/.metro/runtime' } };
    const plan = servicePlan(host, ['--owner', 'org_01M2TNE064H99ECTG4X228Y6B6'], METRO);
    expect(plan.file).toBe('/etc/systemd/system/metro.service');
    expect(plan.content).toContain('[Service]\nUser=metro\nGroup=metro\n');
    expect(plan.content).toContain(
      'ExecStart=/usr/bin/node /var/lib/metro/.npm-global/lib/node_modules/@stage-labs/metro/dist/cli.js serve --owner org_01M2TNE064H99ECTG4X228Y6B6\n',
    );
    expect(plan.content).toContain('Restart=always\nRestartSec=2\nOOMPolicy=continue\nWorkingDirectory=/\n');
    expect(plan.content).toContain('Environment=HOME=/var/lib/metro\nEnvironment=PATH=/var/lib/metro/.npm-global/bin:/usr/local/bin:/usr/bin:/bin\nEnvironment=NPM_CONFIG_PREFIX=/var/lib/metro/.npm-global\nEnvironment=METRO_WEBHOOK_PORT=8421\n');
    expect(plan.content).toContain('WantedBy=multi-user.target');
    expect(plan.content).not.toContain('/root');
    expect(plan.install.map((c) => c.args.join(' '))).toEqual(['systemctl daemon-reload', 'systemctl enable --now metro']);
    expect(plan.hints).toEqual(['Logs:  journalctl -u metro -f']);
  });

  test('--user is for root on Linux only', () => {
    expect(() => servicePlan(linuxUser, [], METRO)).toThrow(/run it as root on Linux/);
    expect(() => servicePlan(mac, [], METRO)).toThrow(/run it as root on Linux/);
  });

  test('another user gets a user unit, with the linger hint', () => {
    const plan = servicePlan(linuxUser, []);
    expect(plan.file).toBe('/home/less/.config/systemd/user/metro.service');
    expect(plan.content).toContain('WantedBy=default.target');
    expect(plan.install.map((c) => c.args.join(' '))).toEqual(['systemctl --user daemon-reload', 'systemctl --user enable --now metro']);
    expect(plan.hints[1]).toContain('loginctl enable-linger less');
  });

  test('macOS gets a launch agent, XML-escaped, with the log dir created first', () => {
    const plan = servicePlan(mac, []);
    expect(plan.kind).toBe('launchd');
    expect(plan.file).toBe('/Users/less/Library/LaunchAgents/box.metro.serve.plist');
    expect(plan.content).toContain('<key>Label</key><string>box.metro.serve</string>');
    expect(plan.content).toContain('<string>/Users/less/a &amp; b/metro</string>');
    expect(plan.content).toContain('<key>KeepAlive</key><true/>');
    expect(plan.content).toContain('<key>StandardOutPath</key><string>/Users/less/.cache/metro/serve/service.log</string>');
    expect(plan.dirs).toEqual(['/Users/less/.cache/metro/serve']);
    expect(plan.install).toEqual([
      { args: ['launchctl', 'bootout', 'gui/501/box.metro.serve'], mayFail: true },
      { args: ['launchctl', 'bootstrap', 'gui/501', '/Users/less/Library/LaunchAgents/box.metro.serve.plist'] },
    ]);
    expect(plan.status.args.join(' ')).toBe('launchctl print gui/501/box.metro.serve');
  });

  test('a path with a space or a percent sign survives the unit file', () => {
    const plan = servicePlan({ ...linuxRoot, cli: '/opt/my metro/cli.js', env: { PATH: '/bin:/opt/100%' } }, []);
    expect(plan.content).toContain('ExecStart=/usr/bin/node "/opt/my metro/cli.js" serve\n');
    expect(plan.content).toContain('Environment="PATH=/bin:/opt/100%%"\n');
  });

  test('anything but Linux and macOS is refused by name', () => {
    expect(() => servicePlan({ ...linuxRoot, platform: 'win32' }, [])).toThrow(/not win32/);
  });
});

describe('metro service install, uninstall and status', () => {
  test('install checks the machine, writes the unit and enables it', async () => {
    const owners: (string | null)[] = [];
    const f = fake(linuxRoot, {
      preflight: ({ owner }) => {
        owners.push(owner);
      },
    });
    expect(await service(['install', '--owner', '0xEF8305E140ac520225DAf050e2f71d5fBCC543e7', ...PUBLIC], f.deps)).toBe(0);
    expect(owners).toEqual([null]);
    expect(f.files.get('/etc/systemd/system/metro.service')).toContain(
      'serve --owner 0xEF8305E140ac520225DAf050e2f71d5fBCC543e7 --public-url https://metro-abc123.agents.metro.box\n',
    );
    expect(f.ran).toEqual(['systemctl daemon-reload', 'systemctl enable --now metro']);
    expect(f.lines[0]).toContain('Installed /etc/systemd/system/metro.service');
  });

  test('install --user metro installs the verified root side first, then the unit, and checks the owner against the metro user files', async () => {
    const seen: (string | undefined)[] = [];
    const f = fake(linuxRoot, {
      preflight: (_args, agents) => {
        seen.push(agents);
      },
    });
    expect(await service(['install', '--owner', 'org_01M2TNE064H99ECTG4X228Y6B6', '--user', 'metro', ...PUBLIC], f.deps)).toBe(0);
    expect(seen).toEqual(['/var/lib/metro/.metro/agents']);
    expect(f.ran).toEqual([`root release ${VERSION} root`, 'systemctl daemon-reload', 'systemctl enable --now metro']);
    expect(f.files.get('/etc/systemd/system/metro.service')).toContain('User=metro\n');
    const inline = fake(linuxRoot);
    expect(await service(['install', '--user=metro', '--port', '8430', ...PUBLIC], inline.deps)).toBe(0);
    expect(inline.files.get('/etc/systemd/system/metro.service')).toContain('dist/cli.js serve --port 8430 --public-url https://metro-abc123.agents.metro.box\n');
  });

  test('install --public-url carries the address into the unit and tells the preflight, and a bad one touches nothing', async () => {
    const urls: (string | null)[] = [];
    const f = fake(linuxRoot, {
      preflight: ({ publicUrl }) => {
        urls.push(publicUrl);
      },
    });
    expect(await service(['install', '--owner', 'org_01M2TNE064H99ECTG4X228Y6B6', '--public-url', 'https://metro-abc123.agents.metro.box', '--user', 'metro'], f.deps)).toBe(0);
    expect(urls).toEqual(['https://metro-abc123.agents.metro.box']);
    expect(f.files.get('/etc/systemd/system/metro.service')).toContain('dist/cli.js serve --owner org_01M2TNE064H99ECTG4X228Y6B6 --public-url https://metro-abc123.agents.metro.box\n');
    const bad = fake(linuxRoot);
    expect(() => service(['install', '--public-url', 'http://metro-abc123.agents.metro.box', '--user', 'metro'], bad.deps)).toThrow(/not an https address/);
    expect([...bad.ran, ...bad.files.keys()]).toEqual([]);
  });

  test('a new install without --public-url says what to pass and touches nothing', () => {
    for (const argv of [['install'], ['install', '--owner', 'org_01M2TNE064H99ECTG4X228Y6B6', '--user', 'metro']]) {
      const f = fake(linuxRoot, { preflight: () => { throw new Error('no preflight without an address'); } });
      expect(() => service(argv, f.deps)).toThrow(/--public-url is required[^]*--public-url https:\/\//);
      expect([...f.ran, ...f.files.keys(), ...f.lines]).toEqual([]);
    }
  });

  test('install --user refuses another name or a missing user before touching anything', () => {
    const other = fake(linuxRoot);
    expect(() => service(['install', '--user', 'bob'], other.deps)).toThrow(/pass --user metro/);
    const missing = fake(linuxRoot, { account: () => null });
    expect(() => service(['install', '--user', 'metro'], missing.deps)).toThrow(/no user metro/);
    expect([...other.ran, ...missing.ran]).toEqual([]);
    expect(other.files.size + missing.files.size).toBe(0);
  });

  test('install refuses while a metro serve is running, and refuses a bad flag before touching anything', () => {
    const running = fake(linuxRoot, { running: () => 4242 });
    expect(() => service(['install', ...PUBLIC], running.deps)).toThrow(/pid 4242.*metro stop/);
    expect(running.files.size).toBe(0);
    const bad = fake(linuxRoot);
    expect(() => service(['install', '--detach'], bad.deps)).toThrow(/unknown argument '--detach'/);
    expect(bad.ran).toEqual([]);
  });

  test('install on a machine that already has the unit says so and touches nothing', async () => {
    const f = fake(linuxRoot);
    f.files.set('/etc/systemd/system/metro.service', 'old');
    expect(await service(['install'], f.deps)).toBe(0);
    expect(f.lines[0]).toContain('already installed');
    expect(f.ran).toEqual([]);
    expect(f.files.get('/etc/systemd/system/metro.service')).toBe('old');
  });

  test('install --user metro on a box that already has the unit only brings the root side to this version', async () => {
    const f = fake(linuxRoot, { preflight: () => { throw new Error('no preflight on a refresh'); } });
    f.files.set('/etc/systemd/system/metro.service', 'old');
    expect(await service(['install', '--user', 'metro'], f.deps)).toBe(0);
    expect(f.ran).toEqual([`root release ${VERSION} root`]);
    expect(f.lines[0]).toContain('follows every update by itself from now on');
    expect(f.files.get('/etc/systemd/system/metro.service')).toBe('old');
    expect(await service(['install', '--owner', 'org_01M2TNE064H99ECTG4X228Y6B6', ...PUBLIC, '--user', 'metro'], f.deps)).toBe(0);
    expect(f.ran).toEqual([`root release ${VERSION} root`, `root release ${VERSION} root`]);
    expect(f.files.get('/etc/systemd/system/metro.service')).toBe('old');
  });

  test('a root side that cannot be verified stops the install before the unit is written', async () => {
    const f = fake(linuxRoot, { release: () => Promise.reject(new Error('the provenance signature does not check out; refused')) });
    await expect(service(['install', '--user', 'metro', ...PUBLIC], f.deps)).rejects.toThrow(/refused/);
    expect(f.files.size).toBe(0);
    expect(f.ran).toEqual([]);
  });

  test('root-upgrade asks for exactly the version given, as metro\'s request, and only root on Linux may run it', async () => {
    const f = fake(linuxRoot);
    expect(await service(['root-upgrade', '0.1.0-beta.248'], f.deps)).toBe(0);
    expect(f.ran).toEqual(['root release 0.1.0-beta.248 metro']);
    await expect(service(['root-upgrade', '0.1.0-beta.248'], fake(linuxUser).deps)).rejects.toThrow(/for root on Linux/);
    expect(() => service(['root-upgrade'], f.deps)).toThrow(/usage: metro service/);
  });

  test('metro stop names the service that is about to restart what it stopped', () => {
    expect(serviceStopHint(linuxRoot, () => false)).toBeNull();
    expect(serviceStopHint(linuxRoot, () => true)).toContain('systemctl stop metro');
    expect(serviceStopHint(linuxUser, () => true)).toContain('systemctl --user stop metro');
    expect(serviceStopHint(mac, () => true)).toContain(`launchctl bootout gui/${String(mac.uid)}/box.metro.serve`);
    expect(serviceStopHint({ ...linuxRoot, platform: 'win32' }, () => true)).toBeNull();
  });

  test('uninstall stops it, removes the unit and reloads; nothing installed is a plain 1', async () => {
    const f = fake(mac);
    expect(await service(['uninstall'], f.deps)).toBe(1);
    expect(f.lines).toEqual(['metro is not installed as a service on this machine']);
    f.files.set('/Users/less/Library/LaunchAgents/box.metro.serve.plist', 'x');
    expect(await service(['uninstall'], f.deps)).toBe(0);
    expect(f.ran).toEqual(['launchctl bootout gui/501/box.metro.serve']);
    expect(f.files.size).toBe(0);
  });

  test('status reports installed and running as exit codes', async () => {
    const f = fake(linuxUser);
    expect(await service(['status'], f.deps)).toBe(1);
    expect(f.lines[0]).toContain('not installed');
    f.files.set('/home/less/.config/systemd/user/metro.service', 'x');
    expect(await service(['status'], f.deps)).toBe(0);
    expect(f.lines[1]).toContain('running as a systemd service');
    const down = fake(linuxUser, { run: () => ({ status: 3 }) });
    down.files.set('/home/less/.config/systemd/user/metro.service', 'x');
    expect(await service(['status'], down.deps)).toBe(1);
    expect(down.lines[0]).toContain('not running');
  });

  test('anything else prints the usage', () => {
    for (const argv of [[], ['dance'], ['status', 'now'], ['uninstall', '--force']])
      expect(() => service(argv, fake(linuxRoot).deps)).toThrow(/usage: metro service/);
  });
});
