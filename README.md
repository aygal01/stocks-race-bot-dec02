# stocks-race-bot-dec02

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/aygal01/stocks-race-bot-dec02/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/aygal01/stocks-race-bot-dec02/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Multi-asset momentum trading bot for tokenized US stocks (NVDAX, QQQX, SPYX, TSLAX) on Solana: enters when the 60-minute return is positive and the close sits above its 21-bar EMA, sizes each entry at 25% of equity in three slices, and exits on a take-profit ladder (+2%/+3%/+4% over cost) with a 0.8% trailing stop and a 1.2% hard stop. Fully deterministic — no clock, no environment, no randomness. Dev-window grade: +$14.22 net PnL, 27 trades, 0.64% max drawdown.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
