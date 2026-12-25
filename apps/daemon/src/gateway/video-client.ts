import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { CHAT_MCP_HEADER, CHAT_USERS_HEADER } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { agentsDir } from '../agents/files.js';
import { localOwner } from '../agents/file-admin.js';
import { agentUserMissing, claudeHome } from '../agent-user/user.js';
import { receiveHomeFile } from '../agent-user/home-fs.js';
import { readAgentKey } from '../connectors/agent-key.js';
import { readMcpToken } from '../mcp-server/token.js';
import { gatewayUrl } from './relay.js';
import type { VideoTarget } from './video-jobs.js';

const TIMEOUT_MS = 120_000;
const MP4_HEADER = 12;

export function videoIdentity() {
  const enrolled = readAgentKey()?.enrollment;
  if (enrolled == null || enrolled.organization !== localOwner() || agentUserMissing()) return null;
  return { owner: enrolled.organization, server: enrolled.server };
}

export function currentVideoTarget(target: VideoTarget): boolean {
  const current = videoIdentity();
  return current?.owner === target.owner && current.server === target.server;
}

export async function videoRequest(target: VideoTarget, body: Record<string, unknown>): Promise<Response> {
  const url = gatewayUrl();
  const token = readMcpToken(agentsDir());
  if (url === null || token === null || !currentVideoTarget(target)) throw new ApiError('The agent is not connected to its Gateway.', 503);
  const response = await fetch(`${url}/v1/video`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', [CHAT_MCP_HEADER]: target.chat, [CHAT_USERS_HEADER]: target.users.join(',') },
    body: JSON.stringify(body),
  });
  if (response.ok) return response;
  const data: unknown = await response.json();
  const message = isRecord(data) && typeof data.error === 'string' ? data.error : 'The video service did not accept the request.';
  throw new ApiError(message, [401, 408, 429].includes(response.status) ? 503 : response.status);
}

export async function saveVideo(name: string, response: Response) {
  if (response.body === null || response.headers.get('content-type') !== 'video/mp4' || agentUserMissing()) throw new Error('No video stream');
  const stream = response.body;
  const path = join(claudeHome() ?? homedir(), 'videos', name);
  let size = 0;
  async function* checked() {
    let start = Buffer.alloc(0);
    for await (const chunk of stream) {
      size += chunk.length;
      if (start.length < MP4_HEADER) {
        start = Buffer.concat([start, chunk.subarray(0, MP4_HEADER - start.length)]);
        if (start.length === MP4_HEADER && start.toString('ascii', 4, 8) !== 'ftyp') throw new ApiError('The download is not an MP4.', 400);
      }
      yield chunk;
    }
    if (size < MP4_HEADER) throw new Error('Incomplete video stream');
  }
  await receiveHomeFile(path, Readable.from(checked()));
  return { path, size };
}
