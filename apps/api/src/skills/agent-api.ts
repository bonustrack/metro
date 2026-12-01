import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { sendJson } from '@metro-labs/http/api-http';
import { failureText } from '@metro-labs/connectors/db/errors';
import { agentFailure, signedRequest, type AgentRequestDeps } from '../agent-request.js';
import { agentSkillSet, haveOf } from './deliver.js';
import { importSkills } from './import.js';
import type { SkillsDeps } from './model.js';

const SET = '/api/agents/skills';
const IMPORT = '/api/agents/skills/import';
const SET_BODY_MAX = 4096;
const IMPORT_BODY_MAX = 48 * 1024 * 1024;

export type AgentSkillsDeps = SkillsDeps & AgentRequestDeps;

async function answer(req: IncomingMessage, deps: AgentSkillsDeps, path: string): Promise<unknown> {
  const { identity, body } = await signedRequest(req, deps, path === SET ? SET_BODY_MAX : IMPORT_BODY_MAX);
  if (path === SET) return agentSkillSet(deps, identity.owner, identity.agent, haveOf(body));
  return importSkills(deps, identity.owner, identity.agent, body);
}

export function handleAgentSkillsRequest(req: IncomingMessage, res: ServerResponse, deps: AgentSkillsDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (path !== SET && path !== IMPORT) return false;
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  answer(req, deps, path)
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      agentFailure(req, res, err instanceof ApiError ? err : new Error(failureText(err)), 'agent-skills');
    });
  return true;
}
