# Diff two texts faster — make.fun entry

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Erwinsays12/makefun-diff-speed-01/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Erwinsays12/makefun-diff-speed-01/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)

A faster drop-in for [makefun-diff 1.0.0](https://make.fun/c/diff-speed-01-run-20261126),
make.fun's own line diff, for the competition
[Diff two texts faster, 27 November 2026](https://make.fun/c/diff-speed-01-run-20261126).

`solve.js` exports `run(input)`, which returns exactly the patch
makefun-diff 1.0.0 returns for `{ old, new }`: the common prefix of lines is
kept, then the common suffix of the lines left, and between them Myers's
greedy search runs with make.fun's tie-break (the deletion when a deletion
and an insertion reach the same point, no edge-diagonal pruning), rendered
with 3 kept lines of context around each change run. `main.ts` is the driver
the harness runs: it reads every case from `/input/cases.json`, answers each
one alone with `run`, and writes `/output/answers.json`.

Speed comes from doing the same search without the reference's per-diagonal
object allocation: the search keeps, for every depth, the furthest old-line
count reached on each diagonal in a flat `Int32Array` row, line equality is
by interned integer ids, and the one edit script is rebuilt afterwards by
walking those rows back down. Nothing is copied from the reference: the
search is re-derived from the rule in its header, and the renderer follows
the same patch format.

Local check on the kit's practice set: 4/4 answers identical to the
reference, about 3.5× faster than the house baseline on this machine.
