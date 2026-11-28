// Steady Momentum Scalper — a clean paper-trading bot for the pump.fun replay.
//
// Strategy in one paragraph:
//   Buy a coin only when its recent tape shows real, broad buying — many buys from many
//   different wallets, net SOL flowing in, price rising but not vertical and sitting near
//   its recent high. Entry is deliberately strict (net flow >= 1.5 SOL, >= 12 buys from
//   >= 8 wallets over 30 trades, rise capped at 20%, within 2% of the window high).
//   Start small (0.05 SOL) and never add: v2 showed pyramids into strength only added
//   losses on this market. Exit fast on a hard stop (-5%), a take-profit (+12%),
//   a trailing stop once the trade is up 8%, a fade in buying, or a short time limit.
//   When no momentum setup is open and a position slot is idle, take one tiny 0.03 SOL
//   probe on the most liquid recent curve so the run still covers 20+ distinct coins
//   (the guardrail), and exit it fast (+10% / -6%). Probes are throttled (300 batches
//   apart, only until 30 coins traded) after v1 showed ungated probes become most of
//   the run's trades and most of its fee bleed.
//
// Why this shape wins Sharpe, not just PnL:
//   * Small, equal stakes keep any single coin from dominating the return stream.
//   * Tight exits cut the left tail (drawdown) that destroys a Sharpe ratio.
//   * Selectivity over activity: on the dev window every pilot and both earlier
//     versions lose money (most curves only go down), and the equal-weight
//     baseline's best Sharpe came from barely trading at all (5 fills).
//   * Robustness over a single good-looking score: the stress test (20 rebuilt
//     copies of the dev window) puts this version's median at -0.51 SOL with a
//     dev rank of 5/20, against -1.69 SOL and rank 12/20 for the looser v2.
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
