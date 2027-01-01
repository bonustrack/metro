const page = (title: string, body: string, script = ''): string =>
  `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:16px sans-serif;margin:16px}dialog,button,input,select{font:inherit}.row{cursor:pointer;padding:12px}</style></head><body>${body}<script>${script}</script></body></html>`;

const REACT_INPUT = `
const input = document.getElementById('name'), shown = document.getElementById('shown');
let kept = '', tracked = '';
const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
Object.defineProperty(input, 'value', { get() { return native.get.call(this); }, set(value) { tracked = value; native.set.call(this, value); }, configurable: true });
input.addEventListener('input', () => { const now = native.get.call(input); if (now === tracked) return; tracked = now; kept = now; shown.textContent = 'Hello ' + kept; });
input.addEventListener('change', () => { native.set.call(input, kept); });`;

const FORM = `<h1>Account</h1>
<label>Name <input id="name" name="name"></label><p id="shown"></p>
<div id="rich" contenteditable="true" aria-label="Bio"></div>
<label><input type="checkbox" id="terms"> I agree</label>
<label for="plan">Plan</label><select id="plan" name="plan"><option value="f">Free</option><option value="p">Pro</option><option value="t" disabled>Team</option></select>
<label>Birthday <input type="date" name="birthday"></label>
<label>Password <input type="password" name="password" value="hunter2"></label>
<label>Card number <input name="cc" autocomplete="cc-number" value="4242"></label>
<button disabled>Continue</button><div style="display:none"><button>Hidden</button></div>`;

const SPA = `<nav><a href="/spa/one">One</a> <a href="/spa/two">Two</a></nav><main id="view"><h1>One</h1><button id="more">More</button></main>`;
const SPA_JS = `
document.querySelectorAll('nav a').forEach((link) => link.addEventListener('click', (event) => {
  event.preventDefault(); history.pushState({}, '', link.getAttribute('href'));
  setTimeout(() => { document.getElementById('view').innerHTML = '<h1>' + link.textContent + '</h1><p>Loaded</p>'; }, 120);
}));
document.getElementById('more').addEventListener('click', () => { const p = document.createElement('p'); p.textContent = 'One more line'; document.getElementById('view').append(p); });`;

const SHADOW_JS = `
customElements.define('open-box', class extends HTMLElement { connectedCallback() { const root = this.attachShadow({ mode: 'open' });
  root.innerHTML = '<p>Inside</p><button>Shadow button</button><p id="said"></p>'; root.querySelector('button').onclick = () => { root.getElementById('said').textContent = 'Pressed in shadow'; }; } });
customElements.define('shut-box', class extends HTMLElement { connectedCallback() { this.style.cssText = 'display:block;width:200px;height:60px'; this.attachShadow({ mode: 'closed' }).innerHTML = '<p>Secret</p>'; } });`;

const LOGIN = `<h1>Sign in</h1><form id="form"><label>Email <input type="email" name="email" required></label><label>Team <input name="team"></label><label><input type="checkbox" name="stay"> Stay signed in</label><button>Next</button></form>`;
const LOGIN_JS = `document.getElementById('form').addEventListener('submit', (event) => { event.preventDefault(); const data = new FormData(event.target); document.body.innerHTML = '<h1>Welcome ' + data.get('email') + '</h1><p>Team ' + data.get('team') + (data.get('stay') ? ', staying' : '') + '</p>'; });`;

const SEARCH = `<h1>Shop</h1><form action="/results"><input type="search" name="q" aria-label="Search the shop"><button>Search</button></form>`;
const results = (q: string): string => page('Results', `<h1>Results for ${q}</h1><ul>${Array.from({ length: 8 }, (_, i) => `<li><a href="/item/${String(i)}">${q} number ${String(i)}</a> ${String(10 + i)} euros</li>`).join('')}</ul>`);

const ORDER = `<h1>Pizza</h1><label>Size <select name="size"><option>Small</option><option>Medium</option><option>Large</option></select></label>
<label><input type="checkbox"> Extra cheese</label><label><input type="checkbox"> Olives</label><button type="button" id="add">Add to basket</button><button type="button" id="buy">Buy now</button><p id="said"></p>`;
const ORDER_JS = `document.getElementById('add').onclick = () => { document.getElementById('said').textContent = 'Added ' + document.querySelector('select').value + ' ' + document.querySelectorAll(':checked[type=checkbox]').length; };
document.getElementById('buy').onclick = () => { document.getElementById('said').textContent = 'Bought'; };`;

const CANVAS = `<h1>Board</h1><canvas width="300" height="300" style="width:300px;height:300px;touch-action:none"></canvas><p id="said"></p>`;
const CANVAS_JS = `const canvas = document.querySelector('canvas'), ink = canvas.getContext('2d'); ink.fillStyle = '#c33'; ink.fillRect(200, 200, 50, 50); let from;
canvas.addEventListener('pointerdown', (event) => { from = [event.offsetX, event.offsetY]; });
canvas.addEventListener('pointerup', (event) => { const hit = event.offsetX > 200 && event.offsetX < 250 && event.offsetY > 200 && event.offsetY < 250;
  const far = Math.abs(event.offsetX - from[0]) > 40; document.getElementById('said').textContent = far ? 'Dragged' : hit ? 'Hit the square' : 'Missed'; });`;

const LONG = Array.from({ length: 600 }, (_, i) => `<p>Paragraph ${String(i)} says something of a normal length for a page.</p>`).join('');
const DIALOG = `<h1>Files</h1><button id="open">Remove file</button><p id="said">One file</p><dialog aria-label="Sure?"><p>Remove it for good?</p><button id="yes">Remove</button><button id="no">Keep</button></dialog>`;
const DIALOG_JS = `const box = document.querySelector('dialog'); document.getElementById('open').onclick = () => box.showModal(); document.getElementById('no').onclick = () => box.close();
document.getElementById('yes').onclick = () => { box.close(); document.getElementById('said').textContent = 'No file'; };`;

const PAGES: Record<string, string> = {
  '/form': page('Account', FORM, REACT_INPUT), '/spa/one': page('App', SPA, SPA_JS), '/shadow': page('Shadow', '<open-box></open-box><shut-box></shut-box><iframe src="/frame" title="Map" width="200" height="80"></iframe>', SHADOW_JS),
  '/long': page('Long', `<header style="position:sticky;top:0;background:#fff"><button>Menu</button></header>${LONG}`), '/login': page('Sign in', LOGIN, LOGIN_JS), '/shop': page('Shop', SEARCH), '/order': page('Pizza', ORDER, ORDER_JS),
  '/canvas': page('Board', CANVAS, CANVAS_JS), '/dialog': page('Files', DIALOG, DIALOG_JS), '/frame': page('Frame', '<p>In the frame</p>'), '/tabs': page('Links', '<a href="/form" target="_blank">New tab</a> <a href="https://bank.example.net/form">Other site</a> <a href="http://192.168.1.1/">Router</a> <a href="intent://x">App</a>'),
  '/alert': page('Alert', '<button onclick="alert(\'Careful\')">Warn</button>'), '/click': page('Rows', '<div class="row" onclick="this.append(\' opened\')">Row one</div><div style="position:fixed;inset:0;top:300px;background:#fffc" id="cover">Cookie wall</div><button style="margin-top:400px">Under</button>'),
  '/press': page('Press', '<button id="save" onpointerdown="this.classList.add(\'down\')">Save</button><button id="pad">Pad</button><p id="said"></p>', 'const say = (text) => { document.getElementById("said").textContent = text; }; document.getElementById("save").onclick = () => { say("Saved"); }; document.getElementById("pad").ontouchend = (event) => { event.preventDefault(); say("Padded"); };'),
  '/slow': page('Slow', '<button id="go">Load</button><p id="said"></p>', 'document.getElementById("go").onclick = () => { document.getElementById("said").textContent = "Loading"; document.getElementById("said").setAttribute("aria-busy", "true"); setTimeout(() => { document.getElementById("said").removeAttribute("aria-busy"); document.getElementById("said").textContent = "Finished"; }, 1500); };'),
};

export function phonePages(): { port: number; stop: () => void } {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/hop') return Response.redirect('http://bank.example.net/form', 302);
    const body = pathname === '/results' ? results(searchParams.get('q') ?? '') : PAGES[pathname];
    return new Response(body ?? page('Missing', '<h1>Not found</h1>'), { status: body === undefined ? 404 : 200, headers: { 'content-type': 'text/html' } });
  } });
  return { port: server.port ?? 0, stop: () => { server.stop(true).catch(() => undefined); } };
}
