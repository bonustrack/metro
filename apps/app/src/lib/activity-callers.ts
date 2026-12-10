import { OWN_ACCESS, type ActivityCall } from '@metro-labs/client/api/connector-activity';
import type { Member } from '@metro-labs/client/api/organization';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';

export const OWN_ACCESS_WORDS = 'own access';

export interface CallerChoice {
  id: string | null;
  label: string;
}

export interface CallerFace {
  name: string;
  seed: string;
  src: string | null;
  server: Server | undefined;
  person: boolean;
}

export function callerChoices(servers: readonly Server[]): CallerChoice[] {
  if (servers.length === 0) return [];
  return [{ id: null, label: 'All' }, ...servers.map((server) => ({ id: server.id, label: serverLabel(server) })), { id: OWN_ACCESS, label: 'Own access' }];
}

export const knownCaller = (agent: string | null, servers: readonly Server[]): boolean => agent === null || agent === OWN_ACCESS || servers.some((server) => server.id === agent);

const personName = (member: Member | undefined, call: ActivityCall): string => member?.name ?? member?.email ?? call.agentName ?? 'Removed member';

function personFace(call: ActivityCall, members: ReadonlyMap<string, Member>): CallerFace {
  const user = call.user ?? call.id;
  const member = members.get(user);
  return { name: personName(member, call), seed: user, src: member?.picture ?? null, server: undefined, person: true };
}

function agentFace(call: ActivityCall, agent: string, servers: ReadonlyMap<string, Server>): CallerFace {
  const server = servers.get(agent);
  return { name: server === undefined ? (call.agentName ?? 'Removed agent') : serverLabel(server), seed: server?.host ?? agent, src: server?.avatar ?? null, server, person: false };
}

export const callerFace = (call: ActivityCall, servers: ReadonlyMap<string, Server>, members: ReadonlyMap<string, Member>): CallerFace =>
  call.agent === null ? personFace(call, members) : agentFace(call, call.agent, servers);

export const peopleById = (members: readonly Member[]): Map<string, Member> => new Map(members.map((member) => [member.userId, member]));
