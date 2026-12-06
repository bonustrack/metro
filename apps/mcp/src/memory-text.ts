const KIB = 1024;
const MIB = KIB * KIB;
const LINE_WIDTH = 6;

const TAG_START = /<(?=\/?(?:channel|chat-message|system-reminder|memory-index|memory-skill)\b)/gi;
const INVISIBLE = /[\p{Cf}\p{Co}\p{Zl}\p{Zp}]|(?![\t\n\r])\p{Cc}/gu;

const escaped = (char: string): string => {
  const code = char.codePointAt(0) ?? 0;
  const hex = code.toString(16).toUpperCase();
  return code > 0xffff ? `\\u{${hex}}` : `\\u${hex.padStart(4, '0')}`;
};

export const neutral = (text: string): string => text.replace(TAG_START, '&lt;').replace(INVISIBLE, escaped);

export function linesOf(text: string): string[] {
  if (text === '') return [];
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
}

export const numbered = (line: string, at: number): string => `${String(at).padStart(LINE_WIDTH, ' ')}\t${neutral(line)}`;

export function sizeText(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)}M`;
  return bytes >= KIB ? `${(bytes / KIB).toFixed(1)}K` : `${String(bytes)}B`;
}

export const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`);

const KEY_RUN = /(?<![A-Za-z0-9_-])(?:sk-|ghp_|xox[a-z]-|whsec_)([A-Za-z0-9_-]{20,})/g;
const METRO_KEY = /(?<![A-Za-z0-9_-])(?:mcp|mrt)_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/;
const AWS_KEY = /(?<![A-Za-z0-9])AKIA[A-Z0-9]{16}(?![A-Za-z0-9])/;
const PEM_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
const JWT = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;

const looksRandom = (run: string): boolean => /[0-9]/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run);

export const CREDENTIAL_REFUSAL = 'This looks like a credential or an API key: remove it before saving. If it is real, rotate it.';

export function looksLikeCredential(text: string): boolean {
  if (METRO_KEY.test(text) || AWS_KEY.test(text) || PEM_KEY.test(text) || JWT.test(text)) return true;
  for (const match of text.matchAll(KEY_RUN)) if (looksRandom(match[1] ?? '')) return true;
  return false;
}
