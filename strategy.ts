// strategy.ts — Steady Momentum Scalper.
//
// One file, one idea: buy broad-based buying pressure, size small, exit fast.
// Everything here is deterministic: it reads only the batch stream (events, marks,
// fills, account) and iterates insertion-ordered maps. No clock, no Math.random,
// no environment, no network.
//
// ── How a price is read ──────────────────────────────────────────────────────
// A pump.fun curve is a constant-product pool: price (SOL per token) =
// virtual_quote_reserves / virtual_token_reserves, taken from the latest
// post-trade reserves. That is the only price the bot ever uses.
//
// ── The tape ────────────────────────────────────────────────────────────────
// Per mint we keep the last WINDOW trades: side, SOL size, buyer, and the price
// right after the trade. From that window we read:
//   * netSol   — buy SOL minus sell SOL (is money flowing in?)
//   * buys     — number of buy trades (is it busy?)
//   * buyers   — distinct buying wallets (is it broad, or one wallet?)
//   * priceUp  — price now vs price at the window start (is it rising?)
//   * nearHigh — price now vs the window's high (is it still near the top?)
//   * topShare — the largest single buyer's share of buy SOL (whale check)
//
// ── Entries ─────────────────────────────────────────────────────────────────
// Momentum entry (stake FIRST_SOL, pyramid once to MAX_PER_COIN):
//   window trades >= MIN_TRADES, buys >= MIN_BUYS, buyers >= MIN_BUYERS,
//   netSol >= MIN_NET_SOL, 3% <= priceUp <= 50%, price >= 95% of window high,
//   top buyer <= 60% of buy SOL, curve not complete, not in cooldown, and
//   fewer than MAX_OPEN positions committed.
// Probe entry (stake PROBE_SOL, only when a slot is idle and no momentum
// candidate fired this batch): the most liquid recent curve (real SOL >= 1)
// with a real inflow signal, at most one probe per 200 batches, and only
// until 40 distinct coins have been traded. Exits fast (+10% / -6% / short
// hold) and never pyramids. (v1 note: ungated probes were v1's main fee bleed.)
//
// ── Exits (checked every batch for every held position) ─────────────────────
//   * stop loss:   value <= 92% of cost            -> sell all
//   * take profit: value >= 125% of cost           -> sell all
//   * trailing:    once value peaked >= 110% of cost, value <= 90% of peak
//   * fade:        window netSol <= -0.3 SOL       -> sell all
//   * time limit:  held longer than MAX_HOLD slots -> sell all
//   * probe exit:  probe value >= 110% or <= 94% of cost, or held > PROBE_HOLD
// A completed curve is closed by the harness itself; we never order on it.
//
// ── Sizing and caps ─────────────────────────────────────────────────────────
// Every buy is capped by the harness size cap (1% of the curve's real SOL
// reserve, via state.maxBuyLamports), by free cash, by the 5-position cap and
// by the 16-orders-per-batch cap. Buys use 1000 bps slippage, sells 10000 bps
// (a sell must never be refused for the price moving). Minimum round trip is
// 0.01 SOL; every stake here is 0.03 SOL or more.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';
import { LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';

// ── Tunables (SOL units unless noted; slots are chain slots) ────────────────
export const PARAMS = {
  windowTrades: 30, // trades in the entry window
  tapeTrades: 60, // trades kept per curve
  minTrades: 15, // curve must have this many trades before it can be bought
  minBuys: 8, // buy trades inside the window
  minBuyers: 5, // distinct buying wallets inside the window
  minNetSol: 0.5, // net buy SOL inside the window
  minPriceUp: 0.03, // price rise over the window, lower bound
  maxPriceUp: 0.5, // price rise over the window, upper bound
  nearHigh: 0.95, // price now must be >= this share of the window high
  maxTopShare: 0.6, // largest single buyer, share of window buy SOL
  firstSol: 0.05, // first buy of a momentum position (no pyramid in v3)
  addSol: 0, // pyramid disabled in v3: adds lost money in v2
  maxPerCoinSol: 0.05, // most SOL ever put into one coin
  addPriceUp: 0.1, // pyramid only once price is this far above the last buy
  probeSol: 0.03, // probe stake (breadth guardrail)
  minProbeRealSol: 1, // probe needs at least this much real SOL in the curve
  probeMinNetSol: 0.15, // probe needs at least this net inflow over the window
  probeMinBuys: 6, // probe needs at least this many buys over the window
  probeMinBuyers: 3, // probe needs at least this many distinct buyers
  probeGapBatches: 300, // at least this many batches between probes
  probeTargetMints: 30, // stop probing once this many distinct coins traded
  stopLoss: 0.93, // sell when value <= cost * stopLoss (tight stop, wide target)
  takeProfit: 1.3, // sell when value >= cost * takeProfit
  trailArm: 1.15, // trailing stop arms once value >= cost * trailArm
  trail: 0.85, // sell when value <= peak * trail (let runners run)
  fadeNetSol: -0.3, // sell when window net SOL <= this
  maxHoldSlots: 2000, // sell when held longer than this
  probeTake: 1.1, // probe exit up
  probeStop: 0.94, // probe exit down
  probeHoldSlots: 800, // probe exit by time
  cooldownSlots: 500, // wait this long after an exit before re-entering a coin
  maxEntriesPerCoin: 2, // most separate entries per coin over the run
  buySlippageBps: 1000,
  sellSlippageBps: 10000,
} as const;

const SOL = 1_000_000_000; // lamports per SOL, as a plain number for tape math

interface TapeTrade {
  isBuy: boolean;
  sol: number; // SOL size of the trade
  buyer: string;
  price: number; // SOL per token right after the trade
}

interface CurveTape {
  trades: TapeTrade[]; // oldest first, at most PARAMS.tapeTrades
  entries: number; // separate entries taken on this coin
  cooldownUntilSlot: number;
}

interface PositionBook {
  mint: Pubkey;
  buySlot: number; // slot of the first buy decision
  lastBuyPrice: number; // price at the last buy decision
  investedSol: number; // SOL spent on buys so far (excl. tx fees)
  bestValueSol: number; // best mark value seen, SOL
  isProbe: boolean;
}

// Module state: reset every run because the module is loaded once per run.
const tapes = new Map<Pubkey, CurveTape>();
const book = new Map<Pubkey, PositionBook>();
const tradedMints = new Set<Pubkey>();
let lastProbeBatch = -1_000_000; // seq of the last probe buy
let batchesSeen = 0;

function tapeFor(mint: Pubkey): CurveTape {
  let t = tapes.get(mint);
  if (t === undefined) {
    t = { trades: [], entries: 0, cooldownUntilSlot: 0 };
    tapes.set(mint, t);
  }
  return t;
}

/** Price of a curve from its latest reserves; 0 when the curve is unknown. */
function priceOf(state: BotState, mint: Pubkey): number {
  const c = state.curves.get(mint);
  if (c === undefined) return 0;
  const quote = Number(c.virtual_quote_reserves);
  const tokens = Number(c.virtual_token_reserves);
  if (tokens <= 0 || quote <= 0) return 0;
  return quote / tokens;
}

/** Summary of the last `n` trades of a tape. */
function windowStats(t: CurveTape, n: number) {
  const w = t.trades.slice(-n);
  let buySol = 0;
  let netSol = 0;
  let buys = 0;
  const buyers = new Map<string, number>();
  let high = 0;
  for (const tr of w) {
    if (tr.isBuy) {
      buys += 1;
      buySol += tr.sol;
      buyers.set(tr.buyer, (buyers.get(tr.buyer) ?? 0) + tr.sol);
    }
    netSol += tr.isBuy ? tr.sol : -tr.sol;
    if (tr.price > high) high = tr.price;
  }
  let topShare = 0;
  for (const v of buyers.values()) topShare = Math.max(topShare, buySol > 0 ? v / buySol : 0);
  const startPrice = w.length > 0 ? w[0].price : 0;
  const nowPrice = w.length > 0 ? w[w.length - 1].price : 0;
  return { w, buySol, netSol, buys, buyers: buyers.size, high, topShare, startPrice, nowPrice };
}

function toSol(lamports: bigint): number {
  return Number(lamports) / SOL;
}

/** Record this batch's trades into the tapes. */
function ingest(state: BotState, batch: Batch): void {
  for (const e of batch.events) {
    if (e.event !== 'TradeEvent') continue;
    const t = tapeFor(e.mint);
    const price = priceOf(state, e.mint);
    t.trades.push({
      isBuy: e.is_buy,
      sol: toSol(BigInt(e.sol_amount)),
      buyer: e.user,
      price,
    });
    if (t.trades.length > PARAMS.tapeTrades) t.trades.splice(0, t.trades.length - PARAMS.tapeTrades);
  }
}

/** True when the momentum entry signal holds for this curve right now. */
function momentumSignal(state: BotState, mint: Pubkey): boolean {
  const t = tapes.get(mint);
  const curve = state.curves.get(mint);
  if (t === undefined || curve === undefined || curve.complete) return false;
  if (t.trades.length < PARAMS.minTrades) return false;
  if (t.entries >= PARAMS.maxEntriesPerCoin) return false;
  if (state.slot < t.cooldownUntilSlot) return false;
  const s = windowStats(t, PARAMS.windowTrades);
  if (s.w.length < PARAMS.windowTrades) return false;
  if (s.buys < PARAMS.minBuys) return false;
  if (s.buyers < PARAMS.minBuyers) return false;
  if (s.netSol < PARAMS.minNetSol) return false;
  if (s.startPrice <= 0 || s.nowPrice <= 0) return false;
  const up = s.nowPrice / s.startPrice - 1;
  if (up < PARAMS.minPriceUp || up > PARAMS.maxPriceUp) return false;
  if (s.nowPrice < PARAMS.nearHigh * s.high) return false;
  if (s.topShare > PARAMS.maxTopShare) return false;
  return true;
}

/**
 * Decide this batch's orders. Exits first (freeing position slots), then
 * pyramids, then new momentum entries, then at most one probe when idle.
 * Orders are returned in the order they are decided; the shim validates them.
 */
export function decideOrders(state: BotState, batch: Batch): OrderInput[] {
  ingest(state, batch);
  batchesSeen += 1;
  const orders: OrderInput[] = [];
  const tx = state.txFeeLamports();
  let free = state.freeCashLamports();
  let slots = state.hello.caps.max_open_positions - state.committedPositionCount();
  const maxOrders = state.hello.caps.max_orders_per_batch;

  // Reconcile fills: a buy that was rejected/failed never opened a position,
  // so drop its book entry and let the coin be considered again. A sell that
  // filled already had its book entry removed when the exit was decided.
  for (const f of batch.fills) {
    if ((f.status === 'rejected' || f.status === 'failed') && f.side === 'buy') {
      if (!state.positions.has(f.mint)) book.delete(f.mint);
    }
  }

  const push = (o: OrderInput): boolean => {
    if (orders.length >= maxOrders) return false;
    orders.push(o);
    return true;
  };

  // ── 1. Exits ──────────────────────────────────────────────────────────────
  for (const [mint, holding] of state.positions) {
    const pos = book.get(mint);
    const price = priceOf(state, mint);
    if (price <= 0) continue;
    const valueSol = toSol(holding.token_amount) * price;
    const costSol = toSol(holding.cost_lamports);
    if (costSol <= 0) continue;

    let exit = false;
    if (pos === undefined) {
      // A position we did not open (should not happen): protect it with a stop.
      exit = valueSol <= PARAMS.stopLoss * costSol;
    } else if (pos.isProbe) {
      exit =
        valueSol >= PARAMS.probeTake * costSol ||
        valueSol <= PARAMS.probeStop * costSol ||
        state.slot - pos.buySlot > PARAMS.probeHoldSlots;
    } else {
      if (valueSol > pos.bestValueSol) pos.bestValueSol = valueSol;
      const s = windowStats(tapeFor(mint), PARAMS.windowTrades);
      exit =
        valueSol <= PARAMS.stopLoss * costSol ||
        valueSol >= PARAMS.takeProfit * costSol ||
        (pos.bestValueSol >= PARAMS.trailArm * costSol && valueSol <= PARAMS.trail * pos.bestValueSol) ||
        s.netSol <= PARAMS.fadeNetSol ||
        state.slot - pos.buySlot > PARAMS.maxHoldSlots;
    }
    if (!exit) continue;
    if (free < tx) continue; // need the tx fee to send the sell
    if (!push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: PARAMS.sellSlippageBps })) continue;
    free -= tx;
    slots += 1;
    const t = tapeFor(mint);
    t.cooldownUntilSlot = state.slot + PARAMS.cooldownSlots;
    book.delete(mint);
  }

  // ── 2. Pyramids: add into strength, once per position, up to the cap ─────
  for (const [mint, holding] of state.positions) {
    const pos = book.get(mint);
    if (pos === undefined || pos.isProbe) continue;
    if (pos.investedSol >= PARAMS.maxPerCoinSol) continue;
    const price = priceOf(state, mint);
    if (price <= 0 || price < (1 + PARAMS.addPriceUp) * pos.lastBuyPrice) continue;
    const s = windowStats(tapeFor(mint), PARAMS.windowTrades);
    if (s.netSol < PARAMS.minNetSol) continue;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    const cap = state.maxBuyLamports(mint);
    const amount = BigInt(Math.floor(PARAMS.addSol * SOL));
    const spend = amount < cap ? amount : cap;
    if (spend <= 0n || free < spend + tx) continue;
    if (!push({ side: 'buy', mint, quote_lamports: spend, max_slippage_bps: PARAMS.buySlippageBps })) continue;
    free -= spend + tx;
    pos.investedSol += toSol(spend);
    pos.lastBuyPrice = price;
  }

  // ── 3. New momentum entries ───────────────────────────────────────────────
  // Only curves that traded in this batch, in batch order (deterministic).
  const seenThisBatch: Pubkey[] = [];
  for (const e of batch.events) {
    if (e.event === 'TradeEvent' && !seenThisBatch.includes(e.mint)) seenThisBatch.push(e.mint);
  }
  let momentumFired = false;
  for (const mint of seenThisBatch) {
    if (slots <= 0) break;
    if (state.positions.has(mint) || book.has(mint)) continue;
    if (!momentumSignal(state, mint)) continue;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    const cap = state.maxBuyLamports(mint);
    const amount = BigInt(Math.floor(PARAMS.firstSol * SOL));
    const spend = amount < cap ? amount : cap;
    if (spend < BigInt(Math.floor(0.01 * SOL))) continue; // round trip must be >= 0.01 SOL
    if (free < spend + tx) continue;
    if (!push({ side: 'buy', mint, quote_lamports: spend, max_slippage_bps: PARAMS.buySlippageBps })) continue;
    free -= spend + tx;
    slots -= 1;
    momentumFired = true;
    const t = tapeFor(mint);
    t.entries += 1;
    tradedMints.add(mint);
    book.set(mint, {
      mint,
      buySlot: state.slot,
      lastBuyPrice: priceOf(state, mint),
      investedSol: toSol(spend),
      bestValueSol: 0,
      isProbe: false,
    });
  }

  // ── 4. Probe: one small buy when idle, for breadth (20+ coins) ──────────
  // Deliberately rare and gated: v1 probed on almost every idle batch and the
  // probes were most of the run's trades — and most of its fee bleed. A probe
  // now needs a real (if weaker) inflow signal, a 200-batch gap since the last
  // probe, and stops entirely once 40 distinct coins have been traded.
  // Only curves that traded in this batch are considered, so the scan stays
  // cheap no matter how many curves the run has seen.
  if (
    !momentumFired &&
    slots > 0 &&
    orders.length < maxOrders &&
    tradedMints.size < PARAMS.probeTargetMints &&
    batch.seq - lastProbeBatch >= PARAMS.probeGapBatches
  ) {
    let bestMint: Pubkey | null = null;
    let bestNet = 0;
    for (const mint of seenThisBatch) {
      const t = tapes.get(mint);
      if (t === undefined) continue;
      if (state.positions.has(mint) || book.has(mint)) continue;
      if (t.entries >= PARAMS.maxEntriesPerCoin) continue;
      if (state.slot < t.cooldownUntilSlot) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      if (toSol(curve.real_quote_reserves) < PARAMS.minProbeRealSol) continue;
      if (t.trades.length < PARAMS.minTrades) continue;
      const s = windowStats(t, PARAMS.windowTrades);
      if (s.netSol < PARAMS.probeMinNetSol) continue;
      if (s.buys < PARAMS.probeMinBuys || s.buyers < PARAMS.probeMinBuyers) continue;
      if (s.netSol > bestNet) {
        bestNet = s.netSol;
        bestMint = mint;
      }
    }
    if (bestMint !== null) {
      const cap = state.maxBuyLamports(bestMint);
      const amount = BigInt(Math.floor(PARAMS.probeSol * SOL));
      const spend = amount < cap ? amount : cap;
      if (spend >= BigInt(Math.floor(0.01 * SOL)) && free >= spend + tx) {
        if (push({ side: 'buy', mint: bestMint, quote_lamports: spend, max_slippage_bps: PARAMS.buySlippageBps })) {
          free -= spend + tx;
          lastProbeBatch = batch.seq;
          const t = tapeFor(bestMint);
          t.entries += 1;
          tradedMints.add(bestMint);
          book.set(bestMint, {
            mint: bestMint,
            buySlot: state.slot,
            lastBuyPrice: priceOf(state, bestMint),
            investedSol: toSol(spend),
            bestValueSol: 0,
            isProbe: true,
          });
        }
      }
    }
  }

  return orders;
}
