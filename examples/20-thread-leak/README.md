# 20 · Thread leak

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`NotificationSender.sendAsync` starts a **new thread** for every notification and never limits them. The thread count goes from ~60 to ~460, and each thread costs stack memory outside the heap.

## Artifacts

jstack-1.txt, jstack-2.txt and nmt-1.txt, nmt-2.txt — HotSpot 21, collected before and after the leak grows. Attach the `-1` files before the `-2` files.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → Thread samples**: the *Threads* column jumps between the two dumps.
3. **Threads**, group by stack: hundreds of `notification-sender-N` threads with the same stack (`NotificationSender.deliver`).
4. **Heap vs. native → Change between NMT collections**: the *Thread* category grows (+~42 MiB committed); the *Threads* tile shows the NMT thread count.

## What the tool shows

- **Thread count growing** (rule `threads-crescem`): 70 → 470 threads; `notification-sender` grew from 40 to 440.
- Native memory growing: *Thread* +~42 MiB (rule `nmt-cresce`).
- Repeated stack for the `notification-sender-*` threads.

## How to fix it

Use a bounded executor (`Executors.newFixedThreadPool` / a `ThreadPoolTaskExecutor` with queue limits) instead of `new Thread` per task.

[← All examples](../README.md)
