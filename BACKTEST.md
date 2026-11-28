# Backtest results — dev window

Graded with the competition kit's own grader on the frozen dev window
(128,058 pump.fun events, slots 464338836–464741859):

```sh
node tools/backtest.mjs /path/to/kit   # grade-local --driver process
```

Capital 10 SOL. Ranked by hourly Sharpe ratio; a prize also needs net PnL > 0.

## Versions

| Version | Sharpe (hourly) | Net PnL (SOL) | Return | Max drawdown | Win rate | Round trips | Fills | Distinct coins |
|---|---|---|---|---|---|---|---|---|
| v1 | −0.895 | −1.075 | −10.8% | 10.8% | 30.4% | 671 | 1361 | 548 |
| v2 | −0.669 | −1.638 | −16.4% | 18.9% | 20.4% | 334 | 786 | 258 |
| v3 | −0.875 | −0.546 | −5.5% | 5.6% | 25.9% | 255 | 510 | 198 |
| v4 | −0.781 | −0.931 | −9.3% | 9.8% | 22.3% | 336 | 672 | 257 |

All versions pass the guardrails (≥20 distinct mints with round trips ≥ 0.01 SOL,
max drawdown ≤ 50%) and are deterministic (two runs, byte-identical action logs).

## What the iterations taught

- **v1** probed on almost every idle batch: 528 of 760 buys were 0.03 SOL
  probes. Probes were most of the run's trades and most of its fee bleed.
- **v2** gated the probes (signal + 200-batch gap + stop at 40 coins) and
  loosened momentum. Sharpe improved to −0.669 but PnL got worse.
- **v3** went selective (net flow ≥ 1.5 SOL, 12 buys, 8 buyers, rise capped
  at 20%, no pyramid, fast exits). Best PnL (−0.55 SOL) and lowest drawdown
  (5.6%), but a worse Sharpe: small, quick trades make hourly returns tiny
  and mostly negative.
- **v4** tried asymmetric exits (stop −7%, target +30%) because a round trip
  costs ~3% of stake in curve + tx fees, so the breakeven win rate drops to
  ~27%. The win rate fell to 22.3% instead — the tight stop cut trades on noise
  before the wide target could be reached.

## Kit baselines on the same window (for calibration)

| Baseline | Sharpe | Net PnL (SOL) | Max drawdown | Round trips |
|---|---|---|---|---|
| pilot/momentum | −0.579 | −9.437 | 95.4% | 75 |
| pilot/reversion | −0.481 | −3.987 | 49.0% | 425 |
| baseline-equal-weight | −0.223 | −0.019 | 0.9% | 5 |
| baseline-hold-cash | — (no trades) | 0 | 0% | 0 |

Every active strategy loses money on this dev window — most curves only go
down — and the equal-weight baseline's "best" Sharpe comes from barely trading
at all (5 fills, and it fails the 20-coin guardrail). The final window is fresh
6-hour data collected after entries close, so dev numbers are a guide, not a
forecast. The stress test below measures how much of a version's dev score
depends on this window's particular coins.

## Stress test (20 rebuilt copies of the dev window)

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process --stress 20 --stress-jobs 2
```

| Version | Dev PnL (SOL) | Stress median (SOL) | Stress p10 / p90 (SOL) | Copies losing money | Dev rank among copies |
|---|---|---|---|---|---|
| v2 | −1.64 | −1.69 | −2.11 / −1.11 | 20 / 20 | 12 / 20 |
| v3 (final) | −0.55 | −0.51 | −0.70 / −0.39 | 20 / 20 | 5 / 20 |

Both versions lose money on every rebuilt copy — no version is profitable on
this market — but v3's losses are a third of v2's and far more consistent, and
its dev score ranks 5th of 20 copies instead of 12th: v2's better dev Sharpe
(−0.67 vs −0.87) leans on this window's particular coins, while v3's score is
the steadier one. That is why v3 is the submitted version.

## How to read this

- **Sharpe (hourly)** is the ranking metric: steady, controlled gains beat one
  lucky moonshot. A negative Sharpe with a small drawdown means the bot is
  losing slowly and smoothly, not blowing up.
- **Net PnL** must be above 0 for a prize. No version achieves that on dev;
  the final window may differ.
- **Top-coins concentration**: in v2, the 3 best coins made 20.1% of the gains;
  without them the PnL would have been −1.93 SOL instead of −1.64 SOL — the
  result is not carried by one lucky coin.
