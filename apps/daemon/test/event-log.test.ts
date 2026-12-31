import { expect, test } from 'bun:test';
import { join } from 'node:path';

const SCRIPT = `
  const { makeEmit, trainEventToMetroEvent } = await import(${JSON.stringify(join(import.meta.dir, '../src/routes/http.ts'))});
  const { connectorEvent } = await import(${JSON.stringify(join(import.meta.dir, '../src/channels/connector-event.ts'))});
  const emit = makeEmit();
  emit(trainEventToMetroEvent({
    op: 'event', kind: 'inbound', station: 'whatsapp', line: 'metro://whatsapp/acct1/SECRETCHAT', from: 'metro://whatsapp/acct1/user/SECRETSENDER',
    from_name: 'SECRETNAME', message_id: 'SECRETID', text: 'SECRETTEXT', payload: { raw: 'SECRETPAYLOAD' }, line_name: 'SECRETGROUP',
  }, 'whatsapp'));
  emit(connectorEvent({
    id: 'evt1', event: 'message.received', timestamp: '2026-12-31T00:00:00.000Z', data: { text: 'SECRETTEXT', chat: 'SECRETCHAT' },
    connector: { id: 'conn1', key: 'telegram-less', name: 'Telegram' }, sender: { id: 'SECRETSENDER', verified: true },
  }, 'agent1'));
  await new Promise((done) => setTimeout(done, 50));
`;

test("the box's log says that an event arrived, never what it says, who sent it or where", async () => {
  const proc = Bun.spawn(['bun', '-e', SCRIPT], { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, METRO_LOG_LEVEL: 'trace' } });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  expect(err).not.toContain('SECRET');
  expect(out).toBe('');
  expect(code).toBe(0);
  expect(err.match(/event: received/g)).toHaveLength(2);
  expect(err).toContain('"station":"whatsapp","account":"acct1"');
});
