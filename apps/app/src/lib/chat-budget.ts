import type { ChannelBudget } from '@metro-labs/client/api/chat-channel';
import { dollarsWords } from '@metro-labs/client/api/gateway-usage';

const MICROS = 1_000_000;
const BUDGET_MAX = 10_000;
const PRESETS = [0, 1, 5, 20, 100];

export const BUDGET_NOTE = 'Once this chat has cost this much in 24 hours, agents answer only messages addressed to them.';

const words = (dollars: number): string => (Number.isInteger(dollars) ? `$${dollars.toLocaleString('en-US')}` : dollarsWords(Math.round(dollars * MICROS)));

export const budgetWords = ({ limit, spent, estimated }: ChannelBudget): string => `${estimated ? 'about ' : ''}${dollarsWords(Math.round(spent * MICROS))} of ${words(limit)} a day`;

export function budgetHold({ limit, spent }: ChannelBudget): string | null {
  if (spent < limit) return null;
  return limit === 0 ? 'Agents answer here only when you mention them.' : 'The budget of this chat is spent. Mention an agent to get an answer.';
}

export const budgetLabel = (dollars: number): string => (dollars === 0 ? 'Only when addressed' : `${words(dollars)} a day`);

function typedDollars(typed: string): number | null {
  const text = typed.trim().replace(/^\$/, '').replace(',', '.');
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(text)) return null;
  const dollars = Number(text);
  return dollars <= BUDGET_MAX ? dollars : null;
}

export function budgetChoices(limit: number, typed: string): number[] {
  if (typed.trim() !== '') return [typedDollars(typed)].filter((one) => one !== null);
  return [...new Set([...PRESETS, limit])].sort((a, b) => a - b);
}
