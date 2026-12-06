# 11 · Spring scheduler with a single thread

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

Spring Boot's default `TaskScheduler` has **one** thread (`scheduling-1`). `ReconciliationJob` runs for minutes on it, so every other `@Scheduled` method of the application is delayed until it finishes.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we don't know**: "There is only scheduling-1 and it is RUNNABLE running code: every @Scheduled task waits for it".
3. **Threads**, filter *Role = scheduler*: a single thread.
4. The CPU finding shows it is busy the whole time.

## What the tool shows

- Hypothesis: single scheduler thread (rule `scheduling-unico`).
- CPU and repeated stack for `scheduling-1`.

## How to fix it

Set `spring.task.scheduling.pool.size` > 1, or run long jobs on their own executor (`@Async` / a dedicated `ThreadPoolTaskScheduler`).

[← All examples](../README.md)
