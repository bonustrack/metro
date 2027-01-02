import { createHash, createSign, randomBytes, type KeyObject } from 'node:crypto';
import { chatFilesOf, type ChatFile } from '@metro-labs/core/chat';
import { plainFile } from '@metro-labs/core/chat-image';
import { isOrganizationId, jwsOf, jwsSignedBy, METRO_ISSUER, type Jws, type KeySource } from './user-token.js';

const CHAT_TICKET_TYP = 'metro-chat';
const AUDIENCE = 'metro-chat';
const SEND_TICKET_S = 120;
const FILES_TICKET_S = 15 * 60;
const VIEW_TICKET_S = 2 * 60;
export const EPHEMERAL_TICKET_S = 15 * 60;
const SKEW_S = 30;
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const CHAT_USER_RE = /^[A-Za-z0-9_]{1,64}$/;
const NAME_MAX = 120;
const EMAIL_MAX = 254;
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+$/;

export type ChatAct = 'send' | 'run' | 'view' | 'watch' | 'ephemeral' | 'file';

export const isMessageAct = (act: ChatAct): boolean => act === 'send' || act === 'run';

export interface ChatTicketClaims {
  organization: string;
  agent: string;
  chat: string;
  user: string;
  author?: string;
  name: string;
  email: string | null;
  admin: boolean;
  act: ChatAct;
  message: string | null;
  digest: string | null;
  files: ChatFile[];
  group: boolean;
  room?: boolean;
  context?: string | null;
  guest?: boolean;
  authorGuest?: boolean;
}

export interface ChatTicket extends ChatTicketClaims {
  id: string;
  author: string;
  context: string | null;
  guest: boolean;
  authorGuest: boolean;
  expiresAt: number;
}

export interface ChatSigner {
  kid: string;
  privateKey: KeyObject;
}

export const CHAT_TICKET_HEADER = 'x-metro-chat-ticket';

export const textDigest = (text: string): string => createHash('sha256').update(text, 'utf8').digest('base64url');

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

const ticketLife = (act: ChatAct, files: boolean): number => (act === 'ephemeral' ? EPHEMERAL_TICKET_S : !isMessageAct(act) ? VIEW_TICKET_S : files ? FILES_TICKET_S : SEND_TICKET_S);

const guestClaims = ({ guest = false, authorGuest = guest }: ChatTicketClaims): Record<string, unknown> => ({
  ...(guest ? { guest: true } : {}),
  ...(authorGuest ? { aguest: true } : {}),
});

const messageClaims = ({ message, digest, files, context = null }: ChatTicketClaims): Record<string, unknown> => ({
  ...(message === null ? {} : { msg: message }),
  ...(digest === null ? {} : { sha: digest }),
  ...(files.length === 0 ? {} : { files: files.map(plainFile) }),
  ...(context === null ? {} : { ctx: context }),
});

export function signChatTicket(signer: ChatSigner, claims: ChatTicketClaims, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const ttl = ticketLife(claims.act, claims.files.length > 0);
  const head = b64({ alg: 'RS256', typ: CHAT_TICKET_TYP, kid: signer.kid });
  const body = b64({
    iss: METRO_ISSUER,
    aud: AUDIENCE,
    jti: randomBytes(12).toString('base64url'),
    org: claims.organization,
    agent: claims.agent,
    chat: claims.chat,
    sub: claims.user,
    ...(claims.author === undefined || claims.author === claims.user ? {} : { author: claims.author }),
    name: claims.name.slice(0, NAME_MAX),
    ...(claims.email === null ? {} : { email: claims.email }),
    ...(claims.admin ? { admin: true } : {}),
    ...guestClaims(claims),
    act: claims.act,
    ...messageClaims(claims),
    group: claims.group,
    ...(claims.room === true ? { room: true } : {}),
    iat,
    exp: iat + ttl,
  });
  const signature = createSign('RSA-SHA256').update(`${head}.${body}`).sign(signer.privateKey).toString('base64url');
  return `${head}.${body}.${signature}`;
}

const text = (value: unknown, re: RegExp): string | null => (typeof value === 'string' && re.test(value) ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) ? value : null);

function fresh(claims: Record<string, unknown>, act: ChatAct, now: number): number | null {
  const files = Array.isArray(claims.files) && claims.files.length > 0;
  const iat = num(claims.iat);
  const exp = num(claims.exp);
  if (iat === null || exp === null) return null;
  const ttl = ticketLife(act, files);
  if (exp - iat > ttl || iat * 1000 > now + SKEW_S * 1000 || exp * 1000 < now - SKEW_S * 1000) return null;
  return exp * 1000;
}

const emailOf = (value: unknown): string | null => (typeof value === 'string' && value.length <= EMAIL_MAX && EMAIL_RE.test(value) ? value : null);

const ACTS: readonly unknown[] = ['send', 'run', 'view', 'watch', 'ephemeral', 'file'] satisfies ChatAct[];
const isAct = (value: unknown): value is ChatAct => ACTS.includes(value);
const actOf = (value: unknown): ChatAct | null => (isAct(value) ? value : null);

const DIGEST_RE = /^[A-Za-z0-9_-]{43}$/;

type Facts = Pick<ChatTicket, 'message' | 'digest' | 'files' | 'context'>;

function fileFacts(raw: unknown): Facts | null {
  const files = chatFilesOf(raw);
  return files?.length === 1 ? { message: null, digest: null, files, context: null } : null;
}

function messageFacts(claims: Record<string, unknown>, act: ChatAct): Facts | null {
  if (act === 'file') return fileFacts(claims.files);
  if (!isMessageAct(act)) return { message: null, digest: null, files: [], context: null };
  const message = text(claims.msg, ID_RE);
  const digest = text(claims.sha, DIGEST_RE);
  const files = chatFilesOf(claims.files);
  return message === null || digest === null || files === null ? null : { message, digest, files, context: text(claims.ctx, DIGEST_RE) };
}

function ids(claims: Record<string, unknown>): Pick<ChatTicket, 'organization' | 'agent' | 'chat' | 'user' | 'id'> | null {
  const organization = typeof claims.org === 'string' && isOrganizationId(claims.org) ? claims.org : null;
  const agent = text(claims.agent, ID_RE);
  const chat = text(claims.chat, ID_RE);
  const user = text(claims.sub, CHAT_USER_RE);
  const id = text(claims.jti, /^[A-Za-z0-9_-]{16}$/);
  if (organization === null || agent === null || chat === null || user === null || id === null) return null;
  return { organization, agent, chat, user, id };
}

function actorOf(claims: Record<string, unknown>, user: string) {
  const guest = claims.guest === true;
  const group = claims.group === true;
  return {
    author: text(claims.author, CHAT_USER_RE) ?? user,
    name: typeof claims.name === 'string' ? claims.name.slice(0, NAME_MAX) : '',
    email: emailOf(claims.email),
    admin: claims.admin === true && !guest,
    group,
    room: claims.room === true,
    guest,
    authorGuest: claims.aguest === true,
  };
}

function chatTicketOf(claims: Record<string, unknown>, now: number): ChatTicket | null {
  if (claims.iss !== METRO_ISSUER || claims.aud !== AUDIENCE) return null;
  const act = actOf(claims.act);
  const who = ids(claims);
  if (act === null || who === null) return null;
  const expiresAt = fresh(claims, act, now);
  const facts = messageFacts(claims, act);
  if (expiresAt === null || facts === null) return null;
  const actor = actorOf(claims, who.user);
  if (act === 'ephemeral' && (actor.guest || actor.group)) return null;
  return { ...who, ...facts, ...actor, act, expiresAt };
}

const ticketKid = (header: Record<string, unknown> | null): string | null =>
  header?.alg === 'RS256' && header.typ === CHAT_TICKET_TYP && typeof header.kid === 'string' ? header.kid : null;

function ticketParts(token: unknown): { jws: Jws; kid: string; claims: Record<string, unknown> } | null {
  const jws = typeof token === 'string' && token.length <= 8192 ? jwsOf(token) : null;
  if (jws === null) return null;
  const kid = ticketKid(jws.header);
  return kid === null || jws.claims === null ? null : { jws, kid, claims: jws.claims };
}

export async function verifyChatTicket(token: unknown, keys: KeySource, now = Date.now()): Promise<ChatTicket | null> {
  const parts = ticketParts(token);
  if (parts === null) return null;
  const key = await keys.keyFor(parts.kid, now).catch(() => null);
  if (key === null || !jwsSignedBy(parts.jws, key)) return null;
  return chatTicketOf(parts.claims, now);
}
