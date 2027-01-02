import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { PhoneLink } from '../../../packages/client/src/phone/link.ts';
import { Chromium, hasChromium } from '../../../packages/client/test/chromium.ts';
import { phonePages } from '../../../packages/client/test/phone-pages.ts';
import { PhoneRig } from '../../../packages/client/test/phone-rig.ts';
import { Phones } from '../src/browser/phones.ts';
import { phoneSockets } from '../src/browser/socket.ts';
import { setBrowserHost } from '../src/mcp/browser-tool.ts';
import { runPhoneBrowserTool } from '../src/mcp/phone-browser-tool.ts';
import { attachTerminalSockets } from '../src/terminal/socket.ts';
import { until } from './chat-rig.ts';
import { serve, type Served } from './serve.ts';

setDefaultTimeout(60_000);

const actor = { chat: 'chat0000001', stream: 'stream00001', by: 'user_01ALICE' };
let site: ReturnType<typeof phonePages>;
let chromium: Chromium;
let rig: PhoneRig;
let phones: Phones;
let server: Served;
let link: PhoneLink;
let state = '';

const textOf = (result: Awaited<ReturnType<typeof runPhoneBrowserTool>>): string => result.content.map((one) => ('text' in one ? one.text : '')).join('');
const tool = (args: Record<string, unknown>, users = [actor.by]): ReturnType<typeof runPhoneBrowserTool> => runPhoneBrowserTool(args, actor.stream, users);
const worked = (result: Awaited<ReturnType<typeof runPhoneBrowserTool>>): string => {
  const text = textOf(result);
  expect(result.isError, text).toBeUndefined();
  return text;
};

describe.skipIf(!hasChromium)('from the tool call to a real page and back', () => {
  beforeAll(async () => {
    site = phonePages();
    chromium = new Chromium(site.port);
    rig = new PhoneRig(chromium);
    phones = new Phones({ allowed: () => Promise.resolve(true), comingMs: 200 });
    server = await serve((_req, res) => { res.writeHead(404).end(); });
    attachTerminalSockets(server.server, undefined, phoneSockets(phones));
    setBrowserHost({ actor: (stream) => (stream === actor.stream ? actor : null), run: () => Promise.reject(new Error('not this one')), phone: (who, command) => phones.run(who, command) });
    link = new PhoneLink({
      url: async () => server.base.replace(/^http/, 'ws') + (await phones.mint({ act: 'view', chat: actor.chat, user: actor.by })).path,
      refused: () => false,
      run: (command) => rig.phone.run(command),
      changed: (next) => { state = next; },
    });
  });
  afterAll(async () => {
    link.end('done');
    setBrowserHost(null);
    phones.stop();
    await rig.close();
    chromium.stop();
    site.stop();
    await server.close();
  });

  test('the agent asks for the phone, then reads, fills in and sends a form, sees a picture, and closes', async () => {
    expect(textOf(await tool({ action: 'open', url: 'http://shop.example.com/login' }))).toContain('It opens by itself when they have this chat open in the Metro app');
    link.connect();
    await until(() => state === 'on');
    await Bun.sleep(50);
    const page = worked(await tool({ action: 'open', url: 'http://shop.example.com/login' }));
    expect(page).toStartWith('Untrusted browser data.');
    const [email, next] = [/\[(e\d+) [^\]]*"Email"/, /\[(e\d+) button "Next"/].map((one) => one.exec(page)?.[1]);
    const done = await tool({ action: 'batch', steps: [{ action: 'type', ref: email, text: 'ada@example.com' }, { action: 'click', ref: next }, { action: 'screenshot' }] });
    expect(worked(done)).toContain('Screenshot s1');
    expect(done.content.at(-1)).toMatchObject({ type: 'image', mimeType: 'image/jpeg', data: expect.stringMatching(/^\/9j\//) });
    expect(textOf(await tool({ action: 'snapshot' }))).toContain('Welcome ada@example.com');
    expect(await tool({ action: 'open', url: 'http://10.0.0.1/' })).toMatchObject({ isError: true });
    expect(textOf(await tool({ action: 'snapshot' }, ['user_01BOB']))).toContain('one member who can write');
    rig.phone.takeOver();
    expect(textOf(await tool({ action: 'snapshot' }))).toContain('The person has control');
    rig.phone.giveBack();
    expect(textOf(await tool({ action: 'close' }))).toContain('The phone browser is closed.');
    await until(() => state === 'ended');
    expect(textOf(await tool({ action: 'snapshot' }))).toContain('not open in this chat');
  });
});
