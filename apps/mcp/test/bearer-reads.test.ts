import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { revokeAgentToken, tokenHashOf } from '@metro-labs/connectors/db/agent-tokens';
import { boxByTokenHash, findBearer } from '@metro-labs/connectors/db/bearers';
import { bearerWithConnectors, connectorDeliveryStore } from '@metro-labs/connectors/db/connector-delivery';
import { memberships } from '@metro-labs/connectors/db/member-schema';
import { revokeMemberToken } from '@metro-labs/connectors/db/member-tokens';
import { agentKeys, agents } from '@metro-labs/connectors/db/schema';
import { agentSkills, bearerWithSkills } from '@metro-labs/connectors/db/skills';
import { addConnector, assign, enrollAgent, headerSecret, newToken, OWNER, PGLITE_START_MS, STRANGER, testDb, type TestAgent, type TestDb } from './helpers.ts';
import { AT, memberKey, PLAIN, SEATS, seedPeople } from './member-fixture.ts';
import { addOrganizations, addRemote, addSkill, manifest } from './skills-fixture.ts';

const BOX = 'agent000001';
const REMOTE = 'remote00001';
const LINEAR = 'conn0000001';
const NOTION = 'conn0000002';
const FOREIGN = 'conn0000003';

let held: TestDb;
let box: TestAgent;
let key = { key: '', tokenId: '' };

const files = (name: string) => [{ path: 'SKILL.md', bytes: manifest(name) }];
const connectorIds = (read: { assigned: { connector: { id: string } }[] }): string[] => read.assigned.map((row) => row.connector.id);
const store = () => connectorDeliveryStore(() => held.db);

beforeAll(async () => { held = await testDb(); }, PGLITE_START_MS);
beforeEach(async () => {
  await held.reset();
  await seedPeople(held.db);
  await addOrganizations(held.db);
  box = await enrollAgent(held.db, BOX);
  key = await addRemote(held.db, REMOTE);
  await addConnector(held.db, NOTION, 'Notion', headerSecret());
  await addConnector(held.db, LINEAR, 'Linear', headerSecret());
  await addConnector(held.db, FOREIGN, 'Foreign', headerSecret(), { owner: STRANGER });
  for (const agent of [BOX, REMOTE]) {
    await assign(held.db, NOTION, agent, agent === BOX ? JSON.stringify({ write: 'ask' }) : null);
    await assign(held.db, LINEAR, agent);
    await assign(held.db, FOREIGN, agent);
  }
  await addSkill(held.db, { id: 'skill000002', name: 'summary', files: files('summary'), agents: [BOX, REMOTE] });
  await addSkill(held.db, { id: 'skill000001', name: 'report', files: files('report'), agents: [BOX] });
  await addSkill(held.db, { id: 'skill000003', name: 'foreign', owner: STRANGER, files: files('foreign'), agents: [BOX] });
});
afterAll(async () => { await held.close(); });

describe('one read finds the bearer and what it holds', () => {
  test('a box token gets the same agent and the same assignments, policies and skills as the separate reads, never another organization\'s', async () => {
    const hash = tokenHashOf(box.token);
    const read = await bearerWithConnectors(held.db, hash);
    expect(read.bearer).toEqual({ kind: 'box', caller: box.row });
    expect(await findBearer(held.db, hash)).toEqual(read.bearer);
    expect(await boxByTokenHash(held.db, hash)).toEqual(box.row);
    expect(read.assigned).toEqual(await store().assigned(box.row));
    expect(connectorIds(read)).toEqual([LINEAR, NOTION]);
    expect(read.assigned.map((row) => row.assignmentPolicy)).toEqual([null, JSON.stringify({ write: 'ask' })]);
    const skills = await bearerWithSkills(held.db, hash);
    expect(skills.bearer).toEqual(read.bearer);
    expect(skills.skills).toEqual(await agentSkills(held.db, OWNER, BOX));
    expect(skills.skills.map((skill) => skill.name)).toEqual(['report', 'summary']);
  });

  test('an access key gets its agent\'s assignments only while it is live', async () => {
    const hash = tokenHashOf(key.key);
    const read = await bearerWithConnectors(held.db, hash);
    expect(read.bearer).toEqual({ kind: 'key', caller: { agent: REMOTE, owner: OWNER, tokenId: key.tokenId, remote: true, scopes: ['connectors'] } });
    expect(read.bearer?.kind === 'key' ? await store().assigned(read.bearer.caller) : null).toEqual(read.assigned);
    expect(connectorIds(read)).toEqual([LINEAR, NOTION]);
    expect((await bearerWithSkills(held.db, hash)).skills.map((skill) => skill.name)).toEqual(['summary']);
    await revokeAgentToken(held.db, OWNER, REMOTE, key.tokenId, AT);
    expect(await bearerWithConnectors(held.db, hash)).toEqual({ bearer: null, assigned: [] });
    expect(await bearerWithSkills(held.db, hash)).toEqual({ bearer: null, skills: [] });
    expect(await findBearer(held.db, hash)).toBeNull();
  });

  test('an agent moved to another organization takes nothing with it, for its box token and its access keys', async () => {
    await held.db.update(agents).set({ owner: STRANGER }).where(eq(agents.id, BOX));
    await held.db.update(agents).set({ owner: STRANGER }).where(eq(agents.id, REMOTE));
    for (const hash of [tokenHashOf(box.token), tokenHashOf(key.key)]) {
      expect(await bearerWithConnectors(held.db, hash)).toEqual({ bearer: null, assigned: [] });
      expect(await bearerWithSkills(held.db, hash)).toEqual({ bearer: null, skills: [] });
      expect(await findBearer(held.db, hash)).toBeNull();
    }
  });

  test('a box token is refused once the box was enrolled again', async () => {
    const hash = tokenHashOf(box.token);
    await held.db.update(agentKeys).set({ mcpTokenHash: null }).where(and(eq(agentKeys.agent, BOX), eq(agentKeys.owner, OWNER)));
    expect(await bearerWithConnectors(held.db, hash)).toEqual({ bearer: null, assigned: [] });
    expect(await bearerWithSkills(held.db, hash)).toEqual({ bearer: null, skills: [] });
  });

  test('a box with no assignment is still found, with nothing held', async () => {
    const lone = await enrollAgent(held.db, 'agent000002');
    expect(await bearerWithConnectors(held.db, tokenHashOf(lone.token))).toEqual({ bearer: { kind: 'box', caller: lone.row }, assigned: [] });
    expect(await bearerWithSkills(held.db, tokenHashOf(lone.token))).toEqual({ bearer: { kind: 'box', caller: lone.row }, skills: [] });
  });

  test('a member\'s key is found with nothing held, and not once it is revoked or the member left', async () => {
    const plain = await memberKey(held.db, PLAIN, ['connectors', 'memory']);
    const hash = tokenHashOf(plain.key);
    const caller = { member: true, owner: OWNER, membership: SEATS[PLAIN], user: PLAIN, tokenId: plain.id, scopes: ['connectors', 'memory'], admin: false };
    expect(await bearerWithConnectors(held.db, hash)).toEqual({ bearer: { kind: 'member', caller }, assigned: [] });
    expect(await bearerWithSkills(held.db, hash)).toEqual({ bearer: { kind: 'member', caller }, skills: [] });
    expect(await findBearer(held.db, hash)).toEqual({ kind: 'member', caller });
    await revokeMemberToken(held.db, OWNER, SEATS[PLAIN] ?? '', plain.id, AT);
    expect(await findBearer(held.db, hash)).toBeNull();
    const again = await memberKey(held.db, PLAIN);
    await held.db.delete(memberships).where(eq(memberships.id, SEATS[PLAIN] ?? ''));
    expect(await bearerWithConnectors(held.db, tokenHashOf(again.key))).toEqual({ bearer: null, assigned: [] });
  });

  test('an unknown token finds nothing', async () => {
    const hash = tokenHashOf(newToken());
    expect(await bearerWithConnectors(held.db, hash)).toEqual({ bearer: null, assigned: [] });
    expect(await bearerWithSkills(held.db, hash)).toEqual({ bearer: null, skills: [] });
    expect(await findBearer(held.db, hash)).toBeNull();
  });
});
