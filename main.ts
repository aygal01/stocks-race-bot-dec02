// Multi-asset momentum bot for the tokenized-stocks race (NVDAX, QQQX, SPYX, TSLAX).
//
// Idea: the dev window is a slow grind with one or two strong intraday rallies per
// asset and a ~42 bps round-trip cost, so the bot trades rarely and only with the
// trend, then lets winners run under a ladder of take-profits and a trailing stop:
//   - Entry, per asset: the 60-bar return is positive and the close sits above its
//     21-bar EMA. One entry per cycle, in three equal slices, 25% of equity in all.
//   - Exits: sell a third at +2% over cost, half of what is left at +3%, the rest
//     at +4%; a trailing stop 0.8% under the peak close since entry, and a hard
//     stop 1.2% under cost, both sell everything that is left.
//   - One re-entry per asset after a full exit, on the same entry rule.
//   - No new entries in the last hour of the window: a position opened that late
//     has no time to earn its round-trip cost before the final flatten.
// Everything is decided from the bars and the account the harness sends: no clock,
// no environment, no randomness, so two runs give byte-identical action logs.
// Amounts are bigints (micro-USDC); the EMA and the 60-bar return are float64 on
// closes alone, which is deterministic run after run.

import { runBars, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

/** Momentum lookback: the return over this many of the asset's own bars. */
const LOOKBACK_BARS = 60;
/** Trend filter: the close must sit above this EMA of closes. */
const EMA_SPAN = 21;
/** One entry is this share of equity, split into equal slices. */
const ENTRY_BPS = 2500;
const ENTRY_SLICES = 3;
/** Take-profit ladder: [bps over cost, share of the remaining position to sell]. */
const TAKE_PROFITS: ReadonlyArray<readonly [number, number, number]> = [
  [200, 1, 3],
  [300, 1, 2],
  [400, 1, 1],
];
/** Trailing stop: bps under the peak close since entry. */
const TRAIL_BPS = 80;
/** Hard stop: bps under cost. */
const STOP_BPS = 120;
/** How far a fill may move from the close it was decided on. */
const MAX_SLIPPAGE_BPS = 500;
/** Full exits after which the asset may be entered again, at most this many. */
const MAX_REENTRIES = 1;
/** No new entries once this many minutes have passed since the first close. */
const TAIL_GUARD_MINUTES = 1380;
/** Basis points per unit. */
const BPS = 10000n;

interface AssetState {
  /** Every close seen, oldest first (only bars the asset actually had). */
  closes: number[];
  /** The EMA of the closes, seeded on the first close. */
  ema: number | null;
  /** The highest close since the current entry, or null while flat. */
  peak: bigint | null;
  /** Which take-profit levels have already fired on the current position. */
  tpHit: boolean[];
  /** Full exits so far (trailing stop or hard stop). */
  exits: number;
}

const assets = new Map<string, AssetState>();

function assetState(symbol: string): AssetState {
  let s = assets.get(symbol);
  if (s === undefined) {
    s = { closes: [], ema: null, peak: null, tpHit: TAKE_PROFITS.map(() => false), exits: 0 };
    assets.set(symbol, s);
  }
  return s;
}

/** Fold one bar's close into the asset's history and EMA. */
function pushClose(s: AssetState, close: bigint): void {
  const c = Number(close);
  s.closes.push(c);
  const k = 2 / (EMA_SPAN + 1);
  s.ema = s.ema === null ? c : c * k + s.ema * (1 - k);
}

/** True when the asset is trending up: positive 60-bar return, close above EMA. */
function trendingUp(s: AssetState): boolean {
  if (s.closes.length <= LOOKBACK_BARS || s.ema === null) return false;
  const now = s.closes[s.closes.length - 1]!;
  const then = s.closes[s.closes.length - 1 - LOOKBACK_BARS]!;
  return now > then && now > s.ema;
}

await runBars({
  onBatch(state: BarsState, batch) {
    // History first: every bar of this batch, whether we trade on it or not.
    for (const bar of batch.bars) pushClose(assetState(bar.symbol), BigInt(bar.c));
    // Warm-up batches build history only; the harness rejects orders on them.
    if (state.warmingUp) return [];

    const sells: SellInput[] = [];
    const buys: BuyInput[] = [];
    let cashLeft = state.cash;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const elapsedMin = Math.floor((batch.t - state.hello.first_close_ms) / 60000);
    const mayEnter = elapsedMin < TAIL_GUARD_MINUTES;
    // Decide only on assets that actually have a bar in this batch; an asset
    // with no bar here would be decided on a stale close and its order would
    // most likely be rejected at the next open for lack of a bar anyway.
    const present = new Set(batch.bars.map((b) => b.symbol));

    for (const { symbol } of state.hello.symbols) {
      if (!present.has(symbol)) continue;
      const s = assetState(symbol);
      const held = state.positions.get(symbol);
      const close = state.close(symbol);
      if (close === null) continue;

      if (held !== undefined) {
        // Track the peak close since entry for the trailing stop.
        if (s.peak === null || close > s.peak) s.peak = close;
        const value = state.value(symbol, held.qty);
        let done = false;
        // Take-profit ladder, one level per batch at most.
        for (let i = 0; i < TAKE_PROFITS.length; i++) {
          if (s.tpHit[i] === true) continue;
          const [tpBps, num, den] = TAKE_PROFITS[i]!;
          if (value * BPS >= held.cost * (BPS + BigInt(tpBps))) {
            const qty = (held.qty * BigInt(num)) / BigInt(den);
            if (qty > 0n && (num === den || state.value(symbol, qty) >= minNotional)) {
              sells.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
            }
            s.tpHit[i] = true;
            done = true;
            break;
          }
        }
        // Trailing stop under the peak, or hard stop under cost: sell all.
        if (!done && s.peak !== null) {
          const underPeak = close * BPS <= s.peak * (BPS - BigInt(TRAIL_BPS));
          const underCost = value * BPS <= held.cost * (BPS - BigInt(STOP_BPS));
          if (underPeak || underCost) {
            sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
            s.peak = null;
            s.tpHit = TAKE_PROFITS.map(() => false);
            s.exits += 1;
          }
        }
      } else if (mayEnter && s.exits <= MAX_REENTRIES && trendingUp(s)) {
        // One entry per cycle, in equal slices, capped by the weight room and cash.
        const room = state.weightRoom(symbol);
        const perSlice = (state.equity * BigInt(ENTRY_BPS)) / BPS / BigInt(ENTRY_SLICES);
        let entered = false;
        for (let i = 0; i < ENTRY_SLICES; i++) {
          let slice = perSlice;
          if (slice > room) slice = room;
          if (slice > cashLeft) slice = cashLeft;
          if (slice < minNotional) break;
          buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
          cashLeft -= slice;
          entered = true;
        }
        // The trailing stop tracks the peak from the close the entry was decided on.
        if (entered) s.peak = close;
      }
    }

    // Sells first, then buys; never over the per-bar order cap.
    const orders: OrderInput[] = [...sells, ...buys];
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
