# Technical analysis lab

Fits and checks the smart read on the Signals page (`client/src/smartRead.js`) against real prices.

```
python3 scripts/ta-lab/fetch.py     # about 25 MB of Binance's public candles
scripts/ta-lab/run.sh               # print the checks
scripts/ta-lab/run.sh --write       # and save client/src/smartOdds.js
```

The odds are fitted on candles up to the end of 2022 and checked on 2023 to November 2026. The numbers the app quotes about its own accuracy (`SIGNAL_RECORD` in `smartRead.js` and the `sr*` strings) come from this output, so update them together.

What did not survive the check, and so is not in the app: predicting the next touch with a logistic model over 24 indicators, filtering the Buy and Sell signals by trend, volume or Bitcoin's direction, trend scores on 15 minute and 1 hour candles, and bounces off support and resistance (about 50/50).

Tested on 15 cryptocurrencies and tokenised gold. Stocks and other metals use the same maths but were not tested.
