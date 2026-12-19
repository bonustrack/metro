const COMMENT = /<!--[\s\S]*?-->/g;
const TITLE = /<title\b[^>]*>([\s\S]{0,2000}?)<\/title\s*>/i;
const HIDDEN = /<(script|style|noscript|template|svg|head|iframe|object|canvas)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const PRE = /<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi;
const LINK = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]{0,2000}?)<\/a\s*>/gi;
const HEADING = /<h([1-6])\b[^>]*>/gi;
const ITEM = /<li\b[^>]*>/gi;
const BREAK = /<br\b[^>]*>/gi;
const BLOCK = /<\/?(?:p|div|section|article|header|footer|main|nav|aside|ul|ol|table|thead|tbody|tr|blockquote|form|h[1-6]|dl|dt|dd|figure|figcaption|hr)\b[^>]*>/gi;
const CELL = /<\/t[dh]\s*>/gi;
const TAG = /<[^>]*>/g;
const ENTITY = /&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi;
const HOLD = '\uE000';
const HELD = new RegExp(`${HOLD}(\\d+)${HOLD}`, 'g');

const NAMED: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', mdash: '—', ndash: '–', hellip: '…', copy: '©', reg: '®',
  laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', euro: '€', times: '×',
};

function codePoint(text: string): string | null {
  const value = text.startsWith('#x') || text.startsWith('#X') ? Number.parseInt(text.slice(2), 16) : Number.parseInt(text.slice(1), 10);
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : null;
}

export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, name: string) => (name.startsWith('#') ? codePoint(name) : NAMED[name.toLowerCase()]) ?? whole);
}

function linkOf(href: string, inner: string, base: string): string {
  const text = inner.replace(TAG, '').replace(/\s+/g, ' ').trim();
  if (href.trim().startsWith('#')) return text;
  try {
    const url = new URL(decodeEntities(href.trim()), base);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && text !== '' && url.href !== text) return `[${text}](${url.href})`;
  } catch {
    return text;
  }
  return text;
}

const tidy = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\r\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export function htmlText(html: string, base: string): string {
  const uncommented = html.replace(COMMENT, '');
  const title = TITLE.exec(uncommented)?.[1];
  const held: string[] = [];
  const body = uncommented
    .replace(HIDDEN, ' ')
    .replace(PRE, (_whole, code: string) => {
      held.push(decodeEntities(code.replace(TAG, '')).replace(/^\n+|\s+$/g, ''));
      return `\n\n${HOLD}${String(held.length - 1)}${HOLD}\n\n`;
    })
    .replace(LINK, (_whole, quoted?: string, single?: string, bare?: string, inner?: string) => linkOf(quoted ?? single ?? bare ?? '', inner ?? '', base))
    .replace(HEADING, (_whole, level: string) => `\n\n${'#'.repeat(Number(level))} `)
    .replace(ITEM, '\n- ')
    .replace(BREAK, '\n')
    .replace(BLOCK, '\n\n')
    .replace(CELL, ' | ')
    .replace(TAG, '');
  const text = tidy(decodeEntities(body)).replace(HELD, (_whole, index: string) => `\`\`\`\n${held[Number(index)] ?? ''}\n\`\`\``);
  const named = title === undefined ? '' : tidy(decodeEntities(title.replace(TAG, '')));
  return named === '' ? text : `Title: ${named}\n\n${text}`;
}
