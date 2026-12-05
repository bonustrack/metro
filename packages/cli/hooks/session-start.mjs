#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RULES = join(dirname(dirname(fileURLToPath(import.meta.url))), 'skills', 'METRO.md');
const STANDS_ASIDE = new Set(['memory', 'chat', 'agent']);

const body = (text) => text.replace(/^---[\s\S]*?\n---\n/, '').trim();

function guidance() {
  if (!existsSync(RULES)) return '';
  try {
    return body(readFileSync(RULES, 'utf8'));
  } catch {
    return '';
  }
}

const text = STANDS_ASIDE.has(process.env.METRO_SESSION ?? '') ? '' : guidance();
if (text !== '')
  process.stdout.write(
    `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `This machine runs as a metro agent. Standing rules, from the installed Metro:\n\n${text}` } })}\n`,
  );
