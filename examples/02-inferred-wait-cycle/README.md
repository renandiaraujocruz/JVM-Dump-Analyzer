# 02 · Inferred wait cycle

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

HotSpot and OpenJ9 detect deadlocks themselves and write them at the end of the dump. When that section is missing, the tool still builds the wait-for graph from the `waiting to lock` / `locked` lines and finds the cycle on its own, but marks it as a **hypothesis**.

## Artifacts

jstack-1.txt … jstack-3.txt — real HotSpot 21 dumps of the Spring Boot deadlock, **cut right before the "Found one Java-level deadlock" section**, as happens when a dump is copied from a console log and its end is lost.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we don't know**: "Hypothesis to check: Inferred wait cycle…".
3. **Locks → Wait cycles**: the badge says *inferred cycle* instead of *deadlock declared by the JVM*.
4. Compare with **01-deadlock (Spring Boot)**: same threads, same locks, different confidence.

## What the tool shows

- Hypothesis: inferred wait cycle between `http-nio-8080-exec-1` and `-2`.
- The same contention findings as the declared case.

## How to fix it

Confirm with a complete dump (`jcmd <pid> Thread.print -l`, which always ends with the deadlock report). Then fix the lock order.

[← All examples](../README.md)
