import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { skillDocument } from '@metro-labs/core/skill-check';
import { servedRules, type ServedRules } from '../mcp-server/rules.js';
import { authenticate } from './request-identity.js';

const RULES_ENDPOINT = '/mcp/rules';

export interface MetroRules {
  rules: string;
  from: 'metro' | 'package';
}

export interface RulesDeps {
  packageFile: string;
  served?: () => Promise<ServedRules>;
}

function packageRules(file: string): string | null {
  try {
    const text = skillDocument(readFileSync(file, 'utf8')).body.trim();
    return text === '' ? null : text;
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'rules: the copy of the metro rules in the installed package could not be read');
    return null;
  }
}

export async function metroRules(deps: RulesDeps): Promise<MetroRules | null> {
  const served = await (deps.served ?? servedRules)();
  if (served.ok) return { rules: served.rules, from: 'metro' };
  const rules = packageRules(deps.packageFile);
  if (rules === null) {
    log.warn({ reason: served.reason }, 'rules: the session gets no metro rules from mcp.metro.box nor from the installed package');
    return null;
  }
  log.info({ reason: served.reason }, 'rules: the session gets the copy of the metro rules in the installed package, not the one mcp.metro.box serves');
  return { rules, from: 'package' };
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
}

async function serve(req: IncomingMessage, res: ServerResponse, deps: RulesDeps): Promise<void> {
  if (authenticate(req) === null) {
    res.writeHead(401).end('unauthorized');
    return;
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { allow: 'GET' }).end();
    return;
  }
  const rules = await metroRules(deps);
  if (rules === null) json(res, 503, { error: 'Metro has no rules for this session right now.' });
  else json(res, 200, rules);
}

export function handleRulesEndpoint(req: IncomingMessage, res: ServerResponse, deps: RulesDeps): boolean {
  if ((req.url ?? '').split('?')[0] !== RULES_ENDPOINT) return false;
  serve(req, res, deps).catch((err: unknown) => {
    log.warn({ err: errMsg(err) }, 'rules: request failed');
    if (!res.headersSent) json(res, 500, { error: 'the rules endpoint failed' });
  });
  return true;
}
