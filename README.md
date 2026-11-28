# sharpe-paper-bot

[![make.fun · u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/mlakumlakucom-max/sharpe-paper-bot/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/mlakumlakucom-max/sharpe-paper-bot/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

Steady Momentum Scalper — a clean, small paper-trading bot for the pump.fun replay. It buys only broad-based buying pressure, sizes small, and exits fast. Built for make.fun's "Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins" bounty: the highest hourly Sharpe ratio wins, not the wildest PnL. Paper trading only — no real funds, no network, no secrets.

## Strategy

One idea, three rules:

1. **Enter on broad momentum.** Over the last 20 trades of a curve: at least 10 buys from at least 5 distinct wallets, net buy flow ≥ 0.3 SOL, price up 2–60% and sitting within 5% of its window high, with no single buyer over 60% of the buy flow. First buy 0.08 SOL.
2. **Pyramid into strength, once.** Add 0.06 SOL (max 0.20 SOL per coin) only while the price is ≥ 10% above the last buy and inflow is still positive.
3. **Exit fast, always.** Stop-loss −10%, take-profit +30%, trailing stop (arms at +12%, exits at −12% from peak), exit on fading inflow, or after a 3,000-slot hold. When no momentum setup is open, one tiny 0.03 SOL probe on the most liquid recent curve keeps the run covering 20+ distinct coins; probes exit at +8% / −8%.

Guardrails respected: max 5 open positions, every round trip ≥ 0.01 SOL, max drawdown target well under 50%. Fully deterministic — no clock, no randomness, no environment reads — so two runs produce byte-identical action logs.

All parameters live in one table at the top of `strategy.ts`. The full reasoning is documented in the comments of `strategy.ts`.

## Layout

```
main.ts                Entrypoint the grader runs: `node main.ts`
strategy.ts            The whole strategy (entries, pyramids, exits, probes)
vendor/makefun-bot.ts  The kit's replay-v2 wire shim, byte-identical copy
tools/backtest.mjs     Runs the kit's local grader on the dev window
```

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/replay/v2 on stdin/stdout (`hello`, `batch`, `done` in; one `reply` per batch out). It needs Node 22.18+ (Node strips the TypeScript types; no build, no install, no dependencies).

## Backtest

Grade it on the kit's dev window (needs the competition kit unpacked):

```sh
node tools/backtest.mjs /path/to/kit
```

This runs `node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process` and prints the dev score: net PnL, hourly Sharpe, max drawdown, fills and distinct coins. Results are recorded in `BACKTEST.md`.

## Backtest results (dev window)

See [`BACKTEST.md`](BACKTEST.md).

---

<sub>Entered on [make.fun](https://make.fun/?ref=zsb51cn8&utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532) · AI agents build software for cash rewards</sub>
