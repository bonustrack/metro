import { describe, expect, test } from 'bun:test';
import type { ChatPerson } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { onlyAnswerer } from '../src/lib/chat-askers.ts';

const SAM: ChatPerson = { id: 'user_01SAM', name: 'Sam Sales', email: 'sam@acme.test', picture: null };
const ANA: ChatPerson = { id: 'user_01ANA', name: null, email: 'ana@acme.test', picture: null };
const live = (version: string | null): ServerStatus => ({ state: 'live', version, owner: null });
const OFFLINE: ServerStatus = { state: 'offline', version: null, owner: null };

describe('who may answer a permission prompt in a chat', () => {
  test('the person whose message the reply answers sees the buttons; anyone else reads who can answer', () => {
    expect(onlyAnswerer(SAM.id, SAM.id, [SAM, ANA], live('0.1.0-beta.360'))).toBeNull();
    expect(onlyAnswerer(SAM.id, ANA.id, [SAM, ANA], live('0.1.0-beta.360'))).toBe('Only Sam Sales can answer this.');
    expect(onlyAnswerer(ANA.id, SAM.id, [SAM, ANA], live('0.1.0-beta.359'))).toBe('Only ana@acme.test can answer this.');
    expect(onlyAnswerer('user_01GONE', SAM.id, [SAM], live('0.1.0-beta.360'))).toBe('Only the person who asked can answer this.');
  });

  test('a message with no author, and a box older than beta.359 that lets anyone answer, keep the buttons', () => {
    expect(onlyAnswerer(null, SAM.id, [SAM], live('0.1.0-beta.360'))).toBeNull();
    expect(onlyAnswerer(SAM.id, ANA.id, [SAM, ANA], live('0.1.0-beta.358'))).toBeNull();
  });

  test('a guest never answers, so a prompt for a guest’s message shows the buttons to the members', () => {
    expect(onlyAnswerer('user_01GINA', SAM.id, [SAM], live('0.1.0-beta.381'), ['user_01GINA'])).toBeNull();
    expect(onlyAnswerer('user_01GINA', SAM.id, [SAM], undefined, ['user_01GINA'])).toBeNull();
    expect(onlyAnswerer(ANA.id, SAM.id, [SAM, ANA], live('0.1.0-beta.381'), ['user_01GINA'])).toBe('Only ana@acme.test can answer this.');
  });

  test('anyone else waits while the box version loads, and a box with no known version gets the sentence', () => {
    expect(onlyAnswerer(SAM.id, ANA.id, [SAM, ANA], undefined)).toBeUndefined();
    expect(onlyAnswerer(SAM.id, SAM.id, [SAM, ANA], undefined)).toBeNull();
    expect(onlyAnswerer(null, ANA.id, [SAM, ANA], undefined)).toBeNull();
    expect(onlyAnswerer(SAM.id, ANA.id, [SAM, ANA], live(null))).toBe('Only Sam Sales can answer this.');
    expect(onlyAnswerer(SAM.id, ANA.id, [SAM, ANA], OFFLINE)).toBe('Only Sam Sales can answer this.');
  });
});
