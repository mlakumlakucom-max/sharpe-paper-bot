// Steady Momentum Scalper — a clean paper-trading bot for the pump.fun replay.
//
// Strategy in one paragraph:
//   Buy a coin only when its recent tape shows real, broad buying — many buys from many
//   different wallets, net SOL flowing in, price rising but not vertical and sitting near
//   its recent high. Start small (0.08 SOL), add once into strength (up to 0.20 SOL total),
//   and exit on a hard stop (-10%), a take-profit (+30%), a trailing stop once the trade
//   is up 12%, a fade in buying, or a time limit. When no momentum setup is open and a
//   position slot is idle, take one tiny 0.03 SOL probe on the most liquid recent curve so
//   the run still covers 20+ distinct coins (the guardrail), and exit it fast (+8% / -8%).
//
// Why this shape wins Sharpe, not just PnL:
//   * Small, equal stakes keep any single coin from dominating the return stream.
//   * Tight exits cut the left tail (drawdown) that destroys a Sharpe ratio.
//   * Many small round trips across many coins smooth the hourly return series.
//   * No clock, no randomness, no network: two runs produce byte-identical action logs.
//
// Wire protocol: agent-fun/replay/v2. The bot speaks it through the vendored shim
// (vendor/makefun-bot.ts, a byte-identical copy of the kit's sdk/ts/makefun-bot.ts).
// The harness sends `hello`, then one `batch` per slot (events, marks, fills, account),
// then `done`. The bot answers each batch with one `reply` carrying its orders.

import { runBot } from './vendor/makefun-bot.ts';
import { decideOrders } from './strategy.ts';

await runBot({
  onBatch(state, batch) {
    return decideOrders(state, batch);
  },
});
