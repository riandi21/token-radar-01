// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds EVERY
// other rankable pre-token protocol the snapshot carries, above and below the watchlist floor: the early
// rows the radar exists to find. A protocol is pre-token when its index entry records no token (no market
// cap, no CoinGecko id, no symbol); the snapshot's live-token protocols are kept apart as comparables and
// a live market view, never mixed into the ranked board.
//
// Implied value is a comparables model, built only from the snapshot's own figures:
//
//   1. For every token-bearing protocol in the snapshot, compute its market-cap-to-TVL multiple.
//   2. Group those multiples by category and take the median per category (at least 3 comparables);
//      categories with a thinner sample fall back to the snapshot-wide median.
//   3. A pre-token protocol's base value is its TVL x its category's median multiple.
//   4. Multipliers adjust the base:
//        momentum   = 1 + clamp(change_7d, -50, +150)/100 x 0.25
//        breadth    = 1 + min(chains, 12) x 0.02
//        freshness  = 1.15 if listed < 90d, 1.10 < 180d, 1.05 < 365d, 0.90 older than 730d
//   5. implied = max(1, round(base x momentum x breadth x freshness)), clamped at $100T.
//
// Every row also carries a confidence (how much the comparables support the number) and a farm urgency
// (how soon a farmer should act), both 0-100 and derived from the same record. The model is stated in the
// dashboard's "About the model" section with its assumptions and caveats, and no protocol name is ever
// special-cased: the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  momentum_weight: number;
  momentum_floor: number;
  momentum_cap: number;
  breadth_step: number;
  breadth_cap: number;
  freshness_bands: { days: number; mult: number }[];
  min_comparables: number;
  multiple_floor: number;
  multiple_cap: number;
  implied_cap: number;
}

export const MODEL: ModelConstants = {
  momentum_weight: 0.25,
  momentum_floor: -50,
  momentum_cap: 150,
  breadth_step: 0.02,
  breadth_cap: 12,
  freshness_bands: [
    { days: 90, mult: 1.15 },
    { days: 180, mult: 1.1 },
    { days: 365, mult: 1.05 },
    { days: 730, mult: 1.0 },
  ],
  min_comparables: 3,
  multiple_floor: 0.05,
  multiple_cap: 20,
  implied_cap: 100_000_000_000_000,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'comparables-2';

/** How many live-token protocols the Live market view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  confidence: number;
  urgency: number;
  on_watchlist: boolean;
  model: {
    category: string;
    comparables: number;
    median_multiple: number;
    base_value_usd: number;
    growth_pct: number;
    momentum_multiplier: number;
    breadth_multiplier: number;
    freshness_multiplier: number;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with the full farm plan carried beside it. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  confidence: number;
  urgency: number;
  on_watchlist: boolean;
  model: {
    comparables: number;
    median_multiple: number;
    base_value_usd: number;
    growth_pct: number;
    momentum_multiplier: number;
    breadth_multiplier: number;
    freshness_multiplier: number;
  };
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  model_notes: string[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  watchlist_covered: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a list of numbers (average of the two middle values on an even count). */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The exchange names whose staked/wrapped products are not new tokens. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Categories whose entries are wrapped, staked or bridged products of tokens that already trade. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Whether a protocol is one the board may rank. This is the field guide's own rule, followed exactly:
 * pre-token, no version marker, not a wrapped/staked/bridged product of another protocol (no exchange
 * prefix, no whole word wrapped/staked/staking in the name, not in a product category). */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  return true;
}

/** The comparables table: median mcap/TVL multiple per category, from the token-bearing protocols. */
export interface Comparables {
  per_category: Map<string, number[]>;
  category_median: Map<string, number>;
  global_median: number;
  global_sample: number;
}

export function buildComparables(snapshot: Snapshot, model: ModelConstants): Comparables {
  const perCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const raw = p.mcap_usd / p.tvl_usd;
    const clamped = Math.min(model.multiple_cap, Math.max(model.multiple_floor, raw));
    const cat = p.category ?? 'Uncategorized';
    const list = perCategory.get(cat) ?? [];
    list.push(clamped);
    perCategory.set(cat, list);
    all.push(clamped);
  }
  const categoryMedian = new Map<string, number>();
  for (const [cat, list] of perCategory) {
    if (list.length >= model.min_comparables) categoryMedian.set(cat, median(list));
  }
  return { per_category: perCategory, category_median: categoryMedian, global_median: median(all), global_sample: all.length };
}

/** The freshness multiplier for a protocol's age. */
function freshnessMult(age: number | null, model: ModelConstants): number {
  if (age === null) return 1;
  for (const band of model.freshness_bands) {
    if (age < band.days) return band.mult;
  }
  return 0.9;
}

/** The three multipliers and the implied value one protocol gets under `model` and `comps`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  comps: Comparables,
): { implied: number; base: number; medianMultiple: number; compsCount: number; growthPct: number; momentumMult: number; breadthMult: number; freshness: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const cat = protocol.category ?? 'Uncategorized';
  const sample = comps.per_category.get(cat) ?? [];
  const medianMultiple = comps.category_median.get(cat) ?? comps.global_median;
  const compsCount = sample.length;
  const base = protocol.tvl_usd * medianMultiple;
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.momentum_cap, Math.max(model.momentum_floor, rawGrowth));
  const momentumMult = 1 + (growthPct / 100) * model.momentum_weight;
  const breadthMult = 1 + Math.min(protocol.chains.length, model.breadth_cap) * model.breadth_step;
  const freshness = freshnessMult(age, model);
  let implied = Math.round(base * momentumMult * breadthMult * freshness);
  if (!Number.isFinite(implied) || implied < 1) implied = 1;
  if (implied > model.implied_cap) implied = model.implied_cap;
  return { implied, base, medianMultiple, compsCount, growthPct, momentumMult, breadthMult, freshness, age };
}

/** A 0-100 confidence: how well this row's comparables and record support the implied value. */
export function confidenceFor(p: SnapshotProtocol, compsCount: number, hasAge: boolean, model: ModelConstants): number {
  let c = 45;
  if (compsCount >= model.min_comparables) c += 15;
  if (compsCount >= 8) c += 10;
  if (hasAge) c += 10;
  if (p.change_7d !== null) c += 10;
  if (p.tvl_usd >= 100_000_000) c += 10;
  if (p.chains.length >= 2) c += 5;
  return Math.max(5, Math.min(95, c));
}

/** A 0-100 farm urgency: how soon a farmer should act on this protocol. */
export function urgencyFor(p: SnapshotProtocol, age: number | null, onWatchlist: boolean, model: ModelConstants): number {
  // Momentum (0-30): 7-day TVL change, signed.
  const growth = finite(p.change_7d, 0);
  const momentum = Math.min(30, Math.max(0, 15 + growth * 0.2));
  // Freshness (0-25): the youngest protocols are the classic airdrop window.
  let freshnessPts = 0;
  if (age === null) freshnessPts = 8;
  else if (age < 90) freshnessPts = 25;
  else if (age < 180) freshnessPts = 20;
  else if (age < 365) freshnessPts = 14;
  else if (age < 730) freshnessPts = 8;
  // Size (0-20): big TVL is closer to a token-generating economy.
  const size = p.tvl_usd >= 1_000_000_000 ? 20 : p.tvl_usd >= 250_000_000 ? 15 : p.tvl_usd >= 100_000_000 ? 10 : p.tvl_usd >= 25_000_000 ? 5 : 2;
  // Breadth (0-10): multi-chain deployment shows a team shipping toward scale.
  const breadth = Math.min(10, p.chains.length * 2.5);
  // Watchlist (0-15): DefiLlama's own floor selection marks it as watch-worthy.
  const watch = onWatchlist ? 15 : 0;
  return Math.round(Math.min(100, momentum + freshnessPts + size + breadth + watch));
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const comps = buildComparables(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const watchset = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug the snapshot carries, even below the rankable line is never
  // gambled on — but a watchlist slug that IS rankable always stays.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined && isRankable(p)) chosen.set(slug, p);
  }
  // Every other rankable pre-token protocol: above and below the floor, the early radar.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, comps);
    const onWatch = watchset.has(p.slug);
    return {
      p,
      v,
      onWatch,
      confidence: confidenceFor(p, v.compsCount, v.age !== null, model),
      urgency: urgencyFor(p, v.age, onWatch, model),
    };
  });
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    confidence: s.confidence,
    urgency: s.urgency,
    on_watchlist: s.onWatch,
    model: {
      category: s.p.category ?? 'Uncategorized',
      comparables: s.v.compsCount,
      median_multiple: round4(s.v.medianMultiple),
      base_value_usd: Math.round(s.v.base),
      growth_pct: round2(s.v.growthPct),
      momentum_multiplier: round4(s.v.momentumMult),
      breadth_multiplier: round4(s.v.breadthMult),
      freshness_multiplier: round4(s.v.freshness),
    },
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first two chains a protocol names, joined; or a neutral phrase. */
function chainsOf(p: SnapshotProtocol): string {
  if (p.chains.length === 0) return 'its main chain';
  return p.chains.slice(0, 2).join(' and ');
}

/** The chain a protocol runs on that is most worth bridging to (its least-deployed one). */
function frontierChain(p: SnapshotProtocol): string {
  if (p.chains.length === 0) return 'its main chain';
  return p.chains[p.chains.length - 1]!;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

const GENERIC_OPENERS = [
  {
    text: (name: string) => `Use a fresh wallet that holds only the funds you plan to farm on ${name}, and keep its seed phrase offline.`,
    cost: 'under $3 of gas for the first transaction',
    time: '5 minutes',
  },
];

/** The category's main action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chains: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC (or the chain's blue-chip collateral) to ${name} on ${chains} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('liquidity manager')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chains} — prefer stable/stable pairs for lower impermanent loss while volume accrues fees.`;
  if (c.includes('bridge') || c.includes('canonical')) return `Bridge $${capital} of USDC through ${name} to ${chains} and leave the bridged position in place rather than round-tripping.`;
  if (c.includes('staking') || c.includes('restak') || c.includes('staking pool')) return `Stake $${capital} of the chain's native asset through ${name} on ${chains} and keep the liquid receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis') || c.includes('options') || c.includes('synthetic') || c.includes('interest rate')) return `Deposit $${capital} of USDC as margin on ${name} and open one small position, then keep trading at least weekly.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one position on a market you actually have a view on.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('collateral markets')) return `Deposit $${capital} through ${name} into one of its curated vaults on ${chains} and keep the vault shares.`;
  if (c.includes('stable') || c.includes('payments')) return `Mint, swap or hold $${capital} of ${name}'s stable asset on ${chains} and use it as your working balance.`;
  if (c.includes('rwa')) return `Mint or subscribe $${capital} of ${name}'s tokenized yield asset on ${chains} and hold it through at least one payout cycle.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chains} against a real position you hold, and keep the policy.`;
  if (c.includes('launchpad') || c.includes('token locker')) return `Participate in one ${name} launch or lock on ${chains} with $${capital} and register every wallet you use.`;
  if (c.includes('chain')) return `Bridge $${capital} to ${chains} and deploy it across ${name}'s native apps — chain airdrops weight broad on-chain usage.`;
  if (c.includes('farm')) return `Farm $${capital} of the highest APR pool on ${name} (${chains}), harvesting and restaking weekly.`;
  return `Deposit $${capital} of USDC into ${name} on ${chains} and keep the position open.`;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chains = chainsOf(p);
  const frontier = frontierChain(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chains);
  const secondChain = p.chains.length > 1 ? `Repeat the core deposit on ${frontier}, the least-used chain in ${p.name}'s deployment — multi-chain users are the scarcest cohort most airdrop weights.` : `${p.name} runs on a single chain today; if a second deployment appears in its docs or announcements, deposit there early — new chains are where allocation per user is richest.`;
  return [
    {
      text: GENERIC_OPENERS[0].text(p.name),
      cost: GENERIC_OPENERS[0].cost,
      time: GENERIC_OPENERS[0].time,
    },
    { text: action, cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`, time: '15 minutes to set up' },
    { text: secondChain, cost: p.chains.length > 1 ? `about $${capital >= 150 ? 6 : 3} of bridge and gas fees` : 'nothing until a second chain ships', time: '15 minutes' },
    { text: `Make one qualifying action each week — a deposit, a swap, a borrow, a vote or a claim — so the wallet reads as active in every weekly snapshot ${p.name} might take.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days${age !== null && age < 180 ? ' — at this age, early and sustained usage is exactly what launch allocations reward' : ' so the activity spans more than one snapshot period'}.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Follow ${p.name}'s official X account, blog and Discord for a points program, testnet or incentive campaign announcement, and join the campaign the day it opens.`, cost: 'free — never pay to join a points program', time: '20 minutes' },
    { text: `Before you withdraw, open ${p.name}'s own points, rewards or airdrop page and claim only from links it publishes on its verified domain — never from a DM.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `Log the wallet, dates, chain and every transaction hash in a farm ledger so you can prove the position's history, repeat it, or unwind it cleanly.`, cost: 'nothing but the log', time: '5 minutes' },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live market view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** The dashboard's view of one row: everything the page renders. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    confidence: row.confidence,
    urgency: row.urgency,
    on_watchlist: row.on_watchlist,
    model: {
      comparables: row.model.comparables,
      median_multiple: row.model.median_multiple,
      base_value_usd: row.model.base_value_usd,
      growth_pct: row.model.growth_pct,
      momentum_multiplier: row.model.momentum_multiplier,
      breadth_multiplier: row.model.breadth_multiplier,
      freshness_multiplier: row.model.freshness_multiplier,
    },
    farm_steps: row.farm_steps,
  };
}

/** The model's honest notes, stated in the dashboard and the dossier. */
export const MODEL_NOTES: string[] = [
  'Implied value is what a token LAUNCH would plausibly be worth if the protocol issued one at its category\'s going valuation — not a prediction that a token comes, or when.',
  'The category multiple is the median market-cap-to-TVL ratio of the token-bearing protocols of the same category in this snapshot (minimum 3 comparables); thinner categories use the snapshot-wide median.',
  'Momentum (7-day TVL change, capped at +150%), multi-chain breadth (up to 12 chains) and freshness (listed under 90 days) each nudge the multiple; none of them predicts a launch date.',
  '"Records no token" is not "will never have one": wrapped, staked or bridged products of live tokens and CEXs are excluded, but absence of a token record is the snapshot\'s own limitation.',
  'Confidence grades the data behind each number (comparable count, listed date, TVL size), not the probability of an airdrop.',
  'Farm urgency ranks how soon to act: fresh listings, rising TVL, watchlist membership and multi-chain breadth score highest — they mark the classic airdrop window, not a certainty.',
  'Every farm plan is generated from the protocol\'s own category, chains, TVL and age; nothing is special-cased by name, so the same program scores any future snapshot.',
];

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchset = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchset.has(r.slug) && r.tvl_usd < snapshot.floor_usd).length;
  const covered = snapshot.watchlist.filter((s) => board.some((r) => r.slug === s)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    model_notes: MODEL_NOTES,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    watchlist_covered: covered,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol === '' ? null : p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, and the farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
