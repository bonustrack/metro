import { log } from '@metro-labs/core/log';
import type { Outcome } from './chat-reply.js';
import { SAID } from './chat-text.js';
import type { CodexSettings } from './codex-config.js';
import { choiceParams } from './codex-start.js';
import type { CodexTurn, Entry } from './codex-turn.js';

const CHECKS_MAX = 20;
const CHECK = `Metro: Persistent mode is on and your turn just ended. Look at what was asked and at what is really done. If a step is left that you can do, do it now, or give it to a worker when it is long, and carry on to the end. If everything is done, if you only wait for a worker or a background job, or if only a person can unblock you, use no tool and answer exactly: ${SAID.quiet}`;

const nothingDone = ({ reply, person }: CodexTurn): boolean => (person && !reply.spoke) || (!reply.worked && (reply.quiet || reply.checks > 0));

export function checkAfter(turn: CodexTurn, outcome: Outcome, settings: CodexSettings): Entry | null {
  const { reply, person, choice } = turn;
  if (outcome.state !== 'done' || nothingDone(turn) || reply.checks >= CHECKS_MAX) return null;
  if (choiceParams(choice, settings).effort !== 'persistent') return null;
  reply.checks += 1;
  reply.worked = false;
  log.info({ check: reply.checks }, 'codex: a persistent turn ended, so the agent is asked to go on if work is left');
  return { reply: person ? reply : null, request: null, text: CHECK, choice, steerable: false };
}
