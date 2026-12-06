# 05 · Wait with no known holder

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`PaymentLedger` is guarded by a `ReentrantLock`. One thread holds it during a slow settlement and five others are parked waiting. Because the dumps were taken without `-l`, HotSpot does not print *Locked ownable synchronizers*, so nobody appears as the owner.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, **`jstack` without `-l`** (on purpose).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → Analysis coverage**: the warning *dump without -l (no synchronizers)*.
3. **Locks**: the `ReentrantLock$NonfairSync` has status *insufficient information*: five parked threads, no holder.
4. **Threads**: `http-nio-8080-exec-1` is sleeping inside `PaymentLedger.settleBatch` — it is the real owner, but the dump cannot prove it.

## What the tool shows

- 5 threads waiting for `ReentrantLock$NonfairSync`, but no thread appears to hold this lock.

## How to fix it

Collect with `jstack -l <pid>` or `jcmd <pid> Thread.print -l` (this is what the finding's next step says). With `-l` the case becomes ordinary lock contention.

[← All examples](../README.md)
