/**
 * AI Cost Allocation Service
 *
 * Splits the Cursor bill of each hour (chargedCents in cursor_usage_events) over the Apex runs of
 * that hour. The split follows the estimated price of each run: its input, output, cache read, and
 * cache write tokens at the stored prices of its model (`ai_pricing`). The shares always add up to
 * the bill.
 *
 * Run hourly after the billing sync completes. Only an hour that received bill rows in the last
 * three hours is split, so older rows keep the cost they have.
 *
 * NOTE: Model names in Cursor billing events (e.g. "composer-2.5-fast") often differ from the model
 * IDs used by the SDK (e.g. "composer-2"), so the bill is split by hour and not by model.
 */
import { and, eq, gt, gte, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { aiPricing, aiUsageEvents } from '../db/schema';
import { lookupPricing } from './aiUsageService';

const HOUR_MS = 60 * 60 * 1000;
/** cost_usd has eight decimals. Shares are whole numbers of this unit, so they add up exactly. */
const UNITS_PER_USD = 1e8;

type ModelPrice = NonNullable<Awaited<ReturnType<typeof lookupPricing>>>;
type TokenCounts = Pick<typeof aiUsageEvents.$inferSelect,
  'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>;

export interface CostAllocationResult {
  events: number;
  /** Events split with the average price because their model has no stored price. */
  missingPriceEvents: number;
}

/**
 * The price for a model with no row in the catalog: the average of the stored Cursor prices for each
 * kind of token. It keeps cache reads cheap and output expensive. Null when no price is stored.
 */
async function averageCursorPrice(at: Date): Promise<ModelPrice | null> {
  const rows = await db.select().from(aiPricing).where(and(
    eq(aiPricing.provider, 'cursor'),
    lte(aiPricing.effectiveFrom, at.toISOString()),
    or(isNull(aiPricing.effectiveTo), gt(aiPricing.effectiveTo, at.toISOString())),
  ));
  if (rows.length === 0) return null;
  const average = (values: string[]) => values.reduce((sum, value) => sum + parseFloat(value), 0) / values.length;
  return {
    inputPerMtok: average(rows.map((row) => row.inputPricePerMtok)),
    outputPerMtok: average(rows.map((row) => row.outputPricePerMtok)),
    cacheReadPerMtok: average(rows.map((row) => row.cacheReadPricePerMtok)),
    cacheWritePerMtok: average(rows.map((row) => row.cacheWritePricePerMtok)),
  };
}

function priceWeight(event: TokenCounts, price: ModelPrice): number {
  return event.inputTokens * price.inputPerMtok
    + event.outputTokens * price.outputPerMtok
    + event.cacheReadTokens * price.cacheReadPerMtok
    + event.cacheWriteTokens * price.cacheWritePerMtok;
}

/** Splits a whole number of units by weight. The largest weight takes what rounding leaves over. */
function splitUnits(total: number, weights: number[]): number[] {
  const sum = weights.reduce((left, right) => left + right, 0);
  const shares = weights.map((weight) => Math.floor(total * (sum > 0 ? weight / sum : 1 / weights.length)));
  shares[weights.indexOf(Math.max(...weights))] += total - shares.reduce((left, right) => left + right, 0);
  return shares;
}

export async function runCostAllocation(): Promise<CostAllocationResult> {
  const result: CostAllocationResult = { events: 0, missingPriceEvents: 0 };
  const windowStart = new Date(Date.now() - 3 * HOUR_MS).toISOString();
  const saId = process.env.CURSOR_SERVICE_ACCOUNT_ID?.trim();

  // The bill of an hour can arrive in parts, so the sum covers all of its rows and not only new ones.
  const buckets = await db.execute<{ bucket: string; total_charged_cents: string }>(sql`
    SELECT
      date_trunc('hour', ts) AS bucket,
      SUM(charged_cents::numeric) AS total_charged_cents
    FROM cursor_usage_events
    WHERE ${saId ? sql`service_account_id = ${saId}` : sql`is_headless = true`}
    GROUP BY date_trunc('hour', ts)
    HAVING MAX(ingested_at) >= ${windowStart}
  `);

  for (const row of buckets.rows) {
    const bucketStart = new Date(row.bucket);
    const bucketEnd = new Date(bucketStart.getTime() + HOUR_MS);
    const totalUnits = Math.round((parseFloat(row.total_charged_cents ?? '0') / 100) * UNITS_PER_USD);
    if (totalUnits <= 0) continue;

    const events = await db
      .select({
        id: aiUsageEvents.id,
        modelId: aiUsageEvents.modelId,
        inputTokens: aiUsageEvents.inputTokens,
        outputTokens: aiUsageEvents.outputTokens,
        cacheReadTokens: aiUsageEvents.cacheReadTokens,
        cacheWriteTokens: aiUsageEvents.cacheWriteTokens,
      })
      .from(aiUsageEvents)
      .where(and(
        eq(aiUsageEvents.provider, 'cursor'),
        gte(aiUsageEvents.createdAt, bucketStart.toISOString()),
        lt(aiUsageEvents.createdAt, bucketEnd.toISOString()),
      ));
    if (events.length === 0) continue;

    const prices = new Map<string, ModelPrice | null>();
    for (const modelId of new Set(events.map((event) => event.modelId))) {
      prices.set(modelId, await lookupPricing('cursor', modelId, bucketStart));
    }
    const missing = events.filter((event) => !prices.get(event.modelId)).length;
    const average = missing > 0 ? await averageCursorPrice(bucketStart) : null;

    const priced = events.map((event) => {
      const price = prices.get(event.modelId) ?? average;
      return price ? priceWeight(event, price) : 0;
    });
    // Without any stored price, every token counts the same.
    const weights = priced.some((weight) => weight > 0)
      ? priced
      : events.map((event) => event.inputTokens + event.outputTokens + event.cacheReadTokens + event.cacheWriteTokens);
    const shares = splitUnits(totalUnits, weights);

    await db.transaction(async (tx) => {
      for (const [index, event] of events.entries()) {
        await tx
          .update(aiUsageEvents)
          .set({ costUsd: (shares[index] / UNITS_PER_USD).toFixed(8), costSource: 'allocated' })
          .where(eq(aiUsageEvents.id, event.id));
      }
    });

    result.events += events.length;
    result.missingPriceEvents += missing;
    console.log(
      `[aiCostAllocation] Bucket ${row.bucket}: split $${(totalUnits / UNITS_PER_USD).toFixed(4)} across ${events.length} event(s), ${missing} without a stored model price`,
    );
  }

  console.log('[aiCostAllocation] Allocation complete');
  return result;
}
