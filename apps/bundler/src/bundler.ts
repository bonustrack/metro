import { branchFromPath, branchPath, channelKey } from './branchChannel.js';

const EAS_PROJECT_ID = '51aa82e1-6457-4e12-a9c2-30def4397e20';
const DEFAULT_PLATFORM = 'android';
const DEFAULT_BRANCH = 'main';
const LAUNCHER_PATH = '/preview-launcher.html';
const NOT_BRANCHES = new Set([LAUNCHER_PATH, '/index.html', '/favicon.svg', '/favicon.ico', '/robots.txt']);

const BUNDLER_HOST = 'bundler.metro.box';
const RELEASE = 'https://github.com/bonustrack/metro/releases/download/app-dev-client';
export const RUNTIME_URL = `${RELEASE}/metro-dev-client.json`;
export const APK_URL = `${RELEASE}/metro-dev-client.apk`;
const RUNTIME_WAIT_MS = 3000;
const RUNTIME_MAX = 200;

const NO_BRANCH_MESSAGE = `No branch in this URL. Load https://${BUNDLER_HOST}/<branch>, for example https://${BUNDLER_HOST}/${DEFAULT_BRANCH}`;
export const OUTDATED_MESSAGE = `This Metro dev client is out of date: this branch has newer code for a newer dev client. Install the new dev client from ${APK_URL}, then open this link again.`;

export interface BundlerDeps {
  mainRuntime: () => Promise<string | null>;
}

const NO_CHECK: BundlerDeps = { mainRuntime: () => Promise.resolve(null) };

function isExpoClient(request: Request): boolean {
  return request.headers.has('expo-platform');
}

export function isBrowserRequest(request: Request): boolean {
  if (isExpoClient(request)) return false;
  return (request.headers.get('accept') ?? '').includes('text/html');
}

export function manifestUrl(channel: string, request: Request, runtime = request.headers.get('expo-runtime-version')): string {
  const target = new URL(`https://u.expo.dev/${EAS_PROJECT_ID}`);
  target.searchParams.set('channel-name', channel);
  if (runtime) target.searchParams.set('runtime-version', runtime);
  target.searchParams.set('platform', request.headers.get('expo-platform') ?? DEFAULT_PLATFORM);
  return target.toString();
}

export async function fetchMainRuntime(): Promise<string | null> {
  try {
    const response = await fetch(RUNTIME_URL, { signal: AbortSignal.timeout(RUNTIME_WAIT_MS) });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null || !('runtime' in body)) return null;
    const { runtime } = body;
    return typeof runtime === 'string' && runtime !== '' && runtime.length <= RUNTIME_MAX ? runtime : null;
  } catch {
    return null;
  }
}

async function createdAt(response: Response): Promise<number | null> {
  if (response.status !== 200) return null;
  const found = /"createdAt"\s*:\s*"([^"]+)"/.exec(await response.clone().text());
  const at = found?.[1] === undefined ? Number.NaN : Date.parse(found[1]);
  return Number.isNaN(at) ? null : at;
}

function branchFromRequest(pathname: string): string | null {
  if (pathname === '/') return DEFAULT_BRANCH;
  return NOT_BRANCHES.has(pathname) ? null : branchFromPath(pathname);
}

async function newerOnRuntime(channel: string, request: Request, headers: Headers, runtime: string, served: Response): Promise<boolean> {
  const moved = new Headers(headers);
  moved.set('expo-runtime-version', runtime);
  moved.delete('expo-current-update-id');
  const latest = await fetch(manifestUrl(channel, request, runtime), { headers: moved }).catch(() => null);
  const latestAt = latest === null ? null : await createdAt(latest);
  if (latestAt === null) return false;
  const servedAt = await createdAt(served);
  return servedAt === null || latestAt > servedAt;
}

async function manifestFor(branch: string, request: Request, deps: BundlerDeps): Promise<Response> {
  const channel = channelKey(branch);
  const headers = new Headers(request.headers);
  headers.delete('host');
  const runtime = request.headers.get('expo-runtime-version');
  const [served, current] = await Promise.all([fetch(manifestUrl(channel, request), { headers }), runtime === null ? null : deps.mainRuntime()]);
  if (current === null || current === runtime) return served;
  if (!(await newerOnRuntime(channel, request, headers, current, served))) return served;
  return new Response(OUTDATED_MESSAGE, { status: 409, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' } });
}

export function handleBundler(request: Request, launcher: string, deps: BundlerDeps = NO_CHECK): Response | Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === LAUNCHER_PATH && !isExpoClient(request)) {
    return new Response(launcher, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
  }
  const branch = branchFromRequest(pathname);
  if (!branch) return new Response(NO_BRANCH_MESSAGE, { status: 404 });
  if (isBrowserRequest(request)) {
    const deepTarget = `https://${BUNDLER_HOST}${branchPath(branch)}`;
    return Response.redirect(`https://${BUNDLER_HOST}${LAUNCHER_PATH}?u=${encodeURIComponent(deepTarget)}`, 302);
  }
  return manifestFor(branch, request, deps);
}
