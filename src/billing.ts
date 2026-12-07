import { roundCents } from "./allowance.ts";
import type { GitHub } from "./github.ts";
import type { Measure, OwnerType } from "./types.ts";

export interface UsageItem {
  date: string;
  product: string;
  sku: string;
  quantity: number;
  unitType: string;
  netAmount: number;
  grossAmount: number;
  discountAmount: number;
  repositoryName?: string;
}

export interface Spend {
  measure: Measure;
  /** Month-to-date total for `measure`, USD. */
  total: number;
  byRepo: Record<string, number>;
  /** Repos (lowercase names) that ran any Actions minutes this month, whatever the measure. */
  activeRepos: string[];
  bySku: Record<string, number>;
  /** Keyed by UTC date, YYYY-MM-DD. */
  byDay: Record<string, number>;
}

export function usagePath(ownerType: OwnerType, owner: string, year: number, month: number): string {
  const base = ownerType === "org" ? `/organizations/${owner}` : `/users/${owner}`;
  // Always pass year and month: without them the endpoint returns a different aggregate.
  return `${base}/settings/billing/usage?year=${year}&month=${month}`;
}

export interface MeasureOptions {
  measure: Measure;
  /** For `gross`: the owner's private repos (any case). Usage in other repos is free and ignored. */
  privateRepos?: Iterable<string>;
}

/**
 * Sum one UTC month of Actions usage.
 *
 * - `net`: what is billed, after included minutes and discounts.
 * - `gross`: private-repo runner minutes at list price, before the included quota. This is
 *   what draws down the plan's free minutes, so pacing it against the quota's value
 *   (e.g. 2,000 minutes ≈ $12 on GitHub Free) keeps a month inside the free tier.
 *   Storage has its own quota and public-repo minutes are free, so both are left out.
 */
export function summarizeUsage(
  items: UsageItem[],
  year: number,
  month: number,
  opts: MeasureOptions = { measure: "net" },
): Spend {
  const prefix = `${year}-${String(month).padStart(2, "0")}-`;
  const spend: Spend = { measure: opts.measure, total: 0, byRepo: {}, activeRepos: [], bySku: {}, byDay: {} };
  const active = new Set<string>();
  const gross = opts.measure === "gross";
  if (gross && !opts.privateRepos) throw new Error("gross measure needs the list of private repos.");
  const priv = new Set([...(opts.privateRepos ?? [])].map((r) => r.toLowerCase()));
  const add = (m: Record<string, number>, k: string, v: number) => (m[k] = roundCents((m[k] ?? 0) + v));
  for (const i of items) {
    if (i.product?.toLowerCase() !== "actions" || !i.date?.startsWith(prefix)) continue;
    if (i.repositoryName && i.unitType?.toLowerCase() === "minutes" && Number(i.quantity) > 0)
      active.add(i.repositoryName.toLowerCase());
    if (gross && (i.unitType?.toLowerCase() !== "minutes" || !priv.has((i.repositoryName ?? "").toLowerCase()))) continue;
    const v = Number(gross ? i.grossAmount : i.netAmount) || 0;
    spend.total += v;
    if (v === 0) continue;
    add(spend.byRepo, i.repositoryName || "(no repository)", v);
    add(spend.bySku, i.sku, v);
    add(spend.byDay, i.date.slice(0, 10), v);
  }
  spend.total = roundCents(spend.total);
  spend.activeRepos = [...active].sort();
  return spend;
}

export async function fetchSpend(
  gh: GitHub,
  ownerType: OwnerType,
  owner: string,
  year: number,
  month: number,
  opts: MeasureOptions = { measure: "net" },
): Promise<Spend> {
  const res = await gh.request<{ usageItems?: UsageItem[] }>("GET", usagePath(ownerType, owner, year, month));
  if (!Array.isArray(res?.usageItems)) throw new Error("Billing usage response has no usageItems array.");
  return summarizeUsage(res.usageItems, year, month, opts);
}
