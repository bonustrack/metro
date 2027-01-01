import { and, eq, gt, sql } from 'drizzle-orm';
import { modelCalls } from '@metro-labs/connectors/db/schema';
import type { Database } from './client.js';

export const BUDGET_WINDOW_MS = 24 * 60 * 60_000;
export const BUDGET_DEFAULT = 5_000_000;

const PRICE = { input: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 };

const estimate = sql`(${modelCalls.inputTokens} * ${sql.raw(String(PRICE.input))} + ${modelCalls.cacheReadTokens} * ${sql.raw(String(PRICE.cacheRead))} + (${modelCalls.cacheWrite5mTokens} + ${modelCalls.cacheWrite1hTokens}) * ${sql.raw(String(PRICE.cacheWrite))} + ${modelCalls.outputTokens} * ${sql.raw(String(PRICE.output))})`;

export interface Spent {
  micros: number;
  estimated: boolean;
}

export async function spentIn(db: Database, owner: string, chat: string, now: number): Promise<Spent> {
  const [row] = await db
    .select({ micros: sql<number>`coalesce(sum(coalesce(${modelCalls.costMicros}, ${estimate})), 0)`.mapWith(Number), estimated: sql<boolean>`coalesce(bool_or(${modelCalls.costMicros} is null and ${estimate} > 0), false)` })
    .from(modelCalls)
    .where(and(eq(modelCalls.owner, owner), eq(modelCalls.chat, chat), gt(modelCalls.at, now - BUDGET_WINDOW_MS)));
  return { micros: Math.round(row?.micros ?? 0), estimated: row?.estimated ?? false };
}

export const limitOf = (budget: number | null): number => budget ?? BUDGET_DEFAULT;
