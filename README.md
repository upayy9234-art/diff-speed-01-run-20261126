# diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/upayy9234-art/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/upayy9234-art/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0: `solve.js` returns
make.fun's own patch of two texts, byte for byte the reference's answer on
every case, and `main.ts` answers a whole case set with it. Lines are
interned to small integers by hashing their spans in place, Myers's greedy
search runs banded on typed arrays inside a count-based bound on the edit
distance (falling back to the full search when the bound is short), and the
patch is assembled from parts — the same script, found faster.

## Run it

```sh
node main.ts
```

The program reads `/input/cases.json` and writes `/output/answers.json`.
Local checks (patch reconstruction, determinism, large structured pair):

```sh
node test.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
