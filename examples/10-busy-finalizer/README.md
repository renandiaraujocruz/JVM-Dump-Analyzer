# 10 · Busy Finalizer thread

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`LegacyFileHandle` closes files in `finalize()`, and the close goes to a slow network share. The JVM has a single `Finalizer` thread; while it is stuck in one `finalize()`, every other object waiting for finalization stays in memory.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we don't know**: "The Finalizer thread is busy in com.exemple.legacy.LegacyFileHandle.finalize…".
3. **Threads**, check *show JVM internal threads*: `Finalizer` is TIMED_WAITING inside application code instead of idle in `ReferenceQueue.remove`.

## What the tool shows

- Hypothesis: busy Finalizer in `LegacyFileHandle.finalize`.

## How to fix it

Replace `finalize()` with `try-with-resources` (`AutoCloseable`) or `java.lang.ref.Cleaner`. Finalization is deprecated for removal; `--finalization=disabled` shows what breaks.

[← All examples](../README.md)
