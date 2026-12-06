# 01 · Deadlock (JBoss EAP)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

Same lock-order deadlock as the Spring Boot case, but with `java.util.concurrent.locks.ReentrantLock` instead of `synchronized`. The threads are WAITING (parked), not BLOCKED, and the owners only appear because the dump was taken with `-l`.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`. Threads named like the EAP/WildFly worker (`default task-N`).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → Platform profile**: the suggestion is JBoss EAP / WildFly.
3. **Locks**: the cycle is between `default task-1` and `default task-2`; the edges are purple (*parked on*) and dashed green (*holds the synchronizer*).
4. Open a thread: **Synchronizers held** lists the `ReentrantLock$NonfairSync` it owns; **Waiting for** shows the one it is parked on.

## What the tool shows

- Deadlock declared by the JVM between `default task-1` and `default task-2`.
- Two contention findings on `ReentrantLock$NonfairSync`, each held by one of the two threads.

## How to fix it

Same as with monitors: a single lock order, or `tryLock(timeout)` and back off.

> **Note:** Compare with **05-wait-without-known-holder**: without `-l`, the owners of j.u.c locks are not listed and the tool cannot close the cycle.

[← All examples](../README.md)
