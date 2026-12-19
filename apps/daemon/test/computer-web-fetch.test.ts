import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { decodeEntities, htmlText } from '../src/computer/html-text.ts';
import { ComputerSession } from '../src/computer/session.ts';
import { COMPUTER_DEFS, NO_AGENT_USER, runComputerTool } from '../src/computer/tools.ts';
import { FETCH_MAX, FETCH_TEXT_MAX } from '../src/computer/web-fetch.ts';
import { freshHome, localHost, textOf } from './computer-host.ts';
import { serve, type Served } from './serve.ts';

const home = freshHome();
const host = localHost(home);
let site: Served;
const fetchPage = (url: unknown) => runComputerTool('web_fetch', { url }, new ComputerSession(), host);

const PAGE = `<!doctype html><html><head><title>The &amp; page</title><style>body{color:red}</style><script>alert(1)</script></head>
<body><!-- hidden --><h1>Hello</h1><p>One&nbsp;line with <a href="/next">a link</a> and <b>bold</b>.</p>
<ul><li>first</li><li>second</li></ul><pre>  keep
    this</pre><noscript>nothing</noscript></body></html>`;

beforeAll(async () => {
  site = await serve((req, res) => {
    const path = req.url ?? '/';
    if (path === '/page') res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
    else if (path === '/moved') res.writeHead(302, { location: '/page' }).end();
    else if (path === '/data') res.writeHead(200, { 'content-type': 'application/json' }).end('{"a":1}');
    else if (path === '/image') res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
    else if (path === '/big') res.writeHead(200, { 'content-type': 'text/plain' }).end('a'.repeat(FETCH_MAX + 50_000));
    else res.writeHead(404, { 'content-type': 'text/plain' }).end('no such page');
  });
});

afterAll(async () => {
  await site.close();
  rmSync(home, { recursive: true, force: true });
});

describe('web_fetch on the computer', () => {
  test('is a read tool, so a runtime may run several at once', () => {
    expect(COMPUTER_DEFS.find((def) => def.name === 'web_fetch')?.group).toBe('read');
  });

  test('an HTML page comes back as its readable text, after its redirects', async () => {
    const result = await fetchPage(`${site.base}/moved`);
    expect(result.isError).toBeUndefined();
    const text = textOf(result);
    expect(text).toStartWith(`${site.base}/page answered 200 (text/html)\n\nTitle: The & page\n\n# Hello`);
    expect(text).toContain(`One line with [a link](${site.base}/next) and bold.`);
    expect(text).toContain('- first\n- second');
    expect(text).toContain('```\n  keep\n    this\n```');
    for (const gone of ['alert', 'color:red', 'hidden', 'nothing', '<'] as const) expect(text.split('\n\n').slice(1).join('\n\n')).not.toContain(gone);
  });

  test('JSON comes as it is, and a page that answers 404 is an error with its text', async () => {
    expect(textOf(await fetchPage(`${site.base}/data`))).toBe(`${site.base}/data answered 200 (application/json)\n\n{"a":1}`);
    const missing = await fetchPage(`${site.base}/nothing`);
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toBe(`${site.base}/nothing answered 404 (text/plain)\n\nno such page`);
  });

  test('a file that is not text is refused and names a way to get it', async () => {
    const result = await fetchPage(`${site.base}/image`);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('which is not text. Download it with bash');
  });

  test('a big answer is cut in bytes and in characters, and says so', async () => {
    const text = textOf(await fetchPage(`${site.base}/big`));
    expect(text).toStartWith(`${site.base}/big answered 200 (text/plain), cut at ${String(FETCH_MAX)} bytes`);
    expect(text).toContain(`[text cut: ${String(FETCH_MAX)} characters in all, the first ${String(FETCH_TEXT_MAX)} are shown]`);
  });

  test('only http and https addresses run, and a server that is not there is an error', async () => {
    for (const bad of ['file:///etc/passwd', 'ftp://example.com/', 'not a url', '', 7]) {
      const result = await fetchPage(bad);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toStartWith('web_fetch: ');
    }
    const down = await fetchPage('http://127.0.0.1:9/');
    expect(down.isError).toBe(true);
    expect(textOf(down)).toStartWith('web_fetch: http://127.0.0.1:9/ could not be fetched as the agent: ');
  });

  test('without an agent user nothing is fetched', async () => {
    const result = await runComputerTool('web_fetch', { url: `${site.base}/page` }, new ComputerSession(), null);
    expect(textOf(result)).toBe(NO_AGENT_USER);
  });
});

describe('HTML as text', () => {
  test('entities are decoded, unknown ones are kept', () => {
    expect(decodeEntities('a &lt;b&gt; &#65;&#x42; &unknownx; &amp;amp;')).toBe('a <b> AB &unknownx; &amp;');
  });

  test('links that go nowhere keep only their text, and tables read across', () => {
    const text = htmlText('<p><a href="javascript:void(0)">menu</a> <a href="#top">top</a></p><table><tr><td>a</td><td>b</td></tr></table>', 'https://example.com/');
    expect(text).toBe('menu top\n\na | b |');
  });
});
