import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { findTailscale, parseServeArgs, requireOwner, servePlan } from '../src/serve.ts';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { serveStateDir } from '../src/control.ts';

const RUNTIME = {
  dir: '/opt/metro/runtime',
  entry: join('/opt/metro/runtime', 'server.ts'),
  trains: join('/opt/metro/runtime', 'trains'),
  manifest: '/opt/cli/runtime/stations.json',
};

const KEYS = [
  'METRO_WEBHOOK_PORT',
  'DATABASE_URL',
  'METRO_HTTP_HOST',
  'METRO_STATE_DIR',
  'XDG_CACHE_HOME',
] as const;
const KEEP = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of KEYS)
    if (KEEP[k] === undefined) delete process.env[k];
    else process.env[k] = KEEP[k];
});

describe('metro serve arguments', () => {
  test('no arguments means 8420, or METRO_WEBHOOK_PORT when set', () => {
    delete process.env.METRO_WEBHOOK_PORT;
    expect(parseServeArgs([])).toEqual({ port: 8420, owner: null, publicUrl: null });
    process.env.METRO_WEBHOOK_PORT = '8422';
    expect(parseServeArgs([])).toEqual({ port: 8422, owner: null, publicUrl: null });
  });

  test('--port in its three spellings wins over the environment', () => {
    process.env.METRO_WEBHOOK_PORT = '8422';
    expect(parseServeArgs(['--port', '8421'])).toEqual({ port: 8421, owner: null, publicUrl: null });
    expect(parseServeArgs(['--port=9000'])).toEqual({ port: 9000, owner: null, publicUrl: null });
    expect(parseServeArgs(['-p', '1'])).toEqual({ port: 1, owner: null, publicUrl: null });
    for (const gone of [['--tunnel'], ['--tunnel', 'tailscale'], ['--tunnel=tailscale'], ['--no-tunnel']])
      expect(() => parseServeArgs(gone)).toThrow(/--tunnel is gone/);
    expect(parseServeArgs(['--owner', '0xEF8305E140ac520225DAf050e2f71d5fBCC543e7'])).toEqual({
      port: 8422,
      owner: null,
      ignoredOwner: '0xEF8305E140ac520225DAf050e2f71d5fBCC543e7',
      publicUrl: null,
    });
    expect(parseServeArgs(['--owner=0xef8305e140ac520225daf050e2f71d5fbcc543e7']).owner).toBeNull();
    expect(parseServeArgs(['--owner', 'org_01M2TNE064H99ECTG4X228Y6B6']).owner).toBe('org_01M2TNE064H99ECTG4X228Y6B6');
    expect(() => parseServeArgs(['--owner', 'org_x'])).toThrow('not an organization id');
    expect(() => parseServeArgs(['--owner', 'less.eth'])).toThrow(/not an organization id/);
  });

  test('a wallet --owner, which every installed unit still carries, never stops serve from starting', () => {
    const empty = mkdtempSync(join(tmpdir(), 'metro-owner-'));
    expect(() => requireOwner(parseServeArgs(['--owner', '0xef8305e140ac520225daf050e2f71d5fbcc543e7']), empty)).not.toThrow();
    expect(() => requireOwner(parseServeArgs([]), empty)).toThrow(/no owner is set/);
    rmSync(empty, { recursive: true, force: true });
  });

  test('--public-url takes an https address with nothing after the host name, in both spellings', () => {
    delete process.env.METRO_WEBHOOK_PORT;
    expect(parseServeArgs(['--public-url', 'https://metro-abc123.agents.metro.box'])).toEqual({ port: 8420, owner: null, publicUrl: 'https://metro-abc123.agents.metro.box' });
    expect(parseServeArgs(['--public-url=https://Metro-ABC123.agents.metro.box/', '--owner', 'org_01M2TNE064H99ECTG4X228Y6B6']).publicUrl).toBe('https://metro-abc123.agents.metro.box');
    expect(parseServeArgs(['--public-url', 'https://box.example:8443']).publicUrl).toBe('https://box.example:8443');
    for (const bad of ['http://metro-abc123.agents.metro.box', 'https://metro-abc123.agents.metro.box/path', 'https://metro-abc123.agents.metro.box/?x=1', 'https://metro-abc123.agents.metro.box/#top', 'https://user:pass@metro-abc123.agents.metro.box', 'metro-abc123.agents.metro.box', '', 'https://'])
      expect(() => parseServeArgs(['--public-url', bad])).toThrow(/not an https address/);
    expect(() => parseServeArgs(['--public-url'])).toThrow(/not an https address/);
    expect(() => parseServeArgs(['--public-url='])).toThrow(/not an https address/);
  });

  test('a bad port or an unknown flag is refused with the usage', () => {
    for (const bad of [['--port', 'x'], ['--port', '70000'], ['--port'], ['--port=']])
      expect(() => parseServeArgs(bad)).toThrow(/not a port/);
    expect(() => parseServeArgs(['--detach'])).toThrow(/unknown argument '--detach'/);
  });
});

describe('the daemon a serve plan starts', () => {
  test('is local, on loopback, with trains and state of its own, and never linked or hosted', () => {
    process.env.DATABASE_URL = 'postgres://prod';
    delete process.env.METRO_HTTP_HOST;
    delete process.env.METRO_STATE_DIR;
    process.env.XDG_CACHE_HOME = '/tmp/cache-home';
    const plan = servePlan({ runtime: RUNTIME, port: 8421, owner: null, tailscaleBin: 'tailscale', publicUrl: null });
    expect(plan.env.METRO_TUNNEL).toBe('tailscale');
    expect(plan.env.METRO_OWNER).toBeUndefined();
    expect(servePlan({ runtime: RUNTIME, port: 8421, owner: 'org_01M2TNE064H99ECTG4X228Y6B6', tailscaleBin: 'tailscale', publicUrl: null }).env.METRO_OWNER).toBe('org_01M2TNE064H99ECTG4X228Y6B6');
    expect(plan.args).toEqual([RUNTIME.entry]);
    expect(plan.cwd).toBe('/opt/metro/runtime');
    expect(plan.env.METRO_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(plan.env.METRO_CLI_BIN).toBe(process.argv[1] ?? '');
    expect(plan.env.METRO_WEBHOOK_PORT).toBe('8421');
    expect(plan.env.METRO_HTTP_HOST).toBe('127.0.0.1');
    expect(plan.env.METRO_TRAINS_DIR).toBe(join('/opt/metro/runtime', 'trains'));
    expect(plan.env.METRO_STATE_DIR).toBe('/tmp/cache-home/metro/serve');
    expect(plan.env.DATABASE_URL).toBeUndefined();
    expect(plan.env.METRO_RUNTIME_STORE).toBe('/opt/metro/runtime');
  });

  test('a runtime store names itself and its manifest to the daemon, so channels attached later install their SDK', () => {
    const store = { dir: '/home/u/.metro/runtime', entry: '/home/u/.metro/runtime/x', trains: '/home/u/.metro/runtime/trains', manifest: '/opt/cli/runtime/stations.json' };
    const plan = servePlan({ runtime: store, port: 8420, owner: null, tailscaleBin: 'tailscale', publicUrl: null });
    expect(plan.cwd).toBe('/home/u/.metro/runtime');
    expect(plan.env.METRO_TRAINS_DIR).toBe('/home/u/.metro/runtime/trains');
    expect(plan.env.METRO_RUNTIME_STORE).toBe('/home/u/.metro/runtime');
    expect(plan.env.METRO_RUNTIME_MANIFEST).toBe('/opt/cli/runtime/stations.json');
  });

  test('the funnel is always on, with the binary the CLI found', () => {
    const plan = servePlan({ runtime: RUNTIME, port: 8420, tailscaleBin: '/Applications/Tailscale.app/Contents/MacOS/Tailscale', owner: null, publicUrl: null });
    expect(plan.env.METRO_TUNNEL).toBe('tailscale');
    expect(plan.env.METRO_TAILSCALE_BIN).toBe('/Applications/Tailscale.app/Contents/MacOS/Tailscale');
  });

  test('a public address replaces the funnel: no Tailscale, every interface, and the address named to the daemon', () => {
    delete process.env.METRO_HTTP_HOST;
    process.env.METRO_TUNNEL = 'tailscale';
    const plan = servePlan({ runtime: RUNTIME, port: 8420, owner: null, tailscaleBin: null, publicUrl: 'https://metro-abc123.agents.metro.box' });
    delete process.env.METRO_TUNNEL;
    expect(plan.env.METRO_PUBLIC_URL).toBe('https://metro-abc123.agents.metro.box');
    expect(plan.env.METRO_TAILSCALE_BIN).toBeUndefined();
    expect(plan.env.METRO_HTTP_HOST).toBe('0.0.0.0');
    process.env.METRO_HTTP_HOST = '10.0.0.5';
    expect(servePlan({ runtime: RUNTIME, port: 8420, owner: null, tailscaleBin: null, publicUrl: 'https://x.example' }).env.METRO_HTTP_HOST).toBe('10.0.0.5');
  });

  test('an explicit host or state dir is kept', () => {
    process.env.METRO_HTTP_HOST = '0.0.0.0';
    process.env.METRO_STATE_DIR = '/var/lib/metro';
    const plan = servePlan({ runtime: RUNTIME, port: 8420, owner: null, tailscaleBin: 'tailscale', publicUrl: null });
    expect(plan.env.METRO_TUNNEL).toBe('tailscale');
    expect(plan.env.METRO_HTTP_HOST).toBe('0.0.0.0');
    expect(plan.env.METRO_STATE_DIR).toBe('/var/lib/metro');
  });

  test('the state dir falls back to ~/.cache without XDG_CACHE_HOME', () => {
    delete process.env.XDG_CACHE_HOME;
    expect(serveStateDir()).toMatch(/\/\.cache\/metro\/serve$/);
  });
});

describe('finding tailscale', () => {
  let dir = '';
  const fake = (name: string, script: string): string => {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  };

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('a connected node passes, a signed-out one and a missing binary fail with the next step', () => {
    dir = mkdtempSync(join(tmpdir(), 'metro-fake-ts-'));
    const running = fake('ts-running', `if [ "$1" = "version" ]; then echo 1.102.2; exit 0; fi\necho '{"BackendState":"Running"}'`);
    const loggedOut = fake('ts-out', `if [ "$1" = "version" ]; then echo 1.102.2; exit 0; fi\necho '{"BackendState":"NeedsLogin"}'`);
    expect(findTailscale([join(dir, 'missing'), running])).toBe(running);
    expect(() => findTailscale([loggedOut])).toThrow(/NeedsLogin[^]*tailscale up/);
    const offline = fake('ts-offline', `if [ "$1" = "version" ]; then echo 1.102.2; exit 0; fi\necho '{"BackendState":"Running","Self":{"Online":false}}'`);
    expect(() => findTailscale([offline])).toThrow(/not connected to the tailnet[^]*tailscale up/);
    const online = fake('ts-online', `if [ "$1" = "version" ]; then echo 1.102.2; exit 0; fi\necho '{"BackendState":"Running","Self":{"Online":true}}'`);
    expect(findTailscale([online])).toBe(online);
    expect(() => findTailscale([join(dir, 'missing')])).toThrow(/needs Tailscale on this machine/);
  });
});
