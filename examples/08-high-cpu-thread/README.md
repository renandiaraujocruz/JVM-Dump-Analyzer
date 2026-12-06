# 08 · High CPU thread

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`DiscountEngine.bestCombination` tries every combination of coupons for a cart — exponential work that keeps one core busy for the whole request.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21 (JDK 11+ dumps include `cpu=` per thread).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: "http-nio-8080-exec-1 used ~10 000 ms of CPU between the first and the last sample (interval of ~10 000 ms)" — practically one full core.
3. **Threads**, sort by *Accumulated CPU*: the thread is at the top.
4. **Flame graph** (bottom-up): the wide block at the top is `DiscountEngine.scoreCombination`.

## What the tool shows

- CPU: `http-nio-8080-exec-1` with ΔCPU ≈ interval.
- Repeated stack (RUNNABLE): CPU rising + same stack = hot loop.

## How to fix it

Bound the search (limit the number of coupons, use a greedy algorithm, cache results). A profiler (JFR, async-profiler) confirms where the time goes.

[← All examples](../README.md)
