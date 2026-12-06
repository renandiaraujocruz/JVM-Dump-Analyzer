# 01 · Deadlock (WebSphere / OpenJ9)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

The same `synchronized` deadlock as the Spring Boot case, captured as OpenJ9 javacores. The format is different (sections `1LKDEADLOCK`, `3XMTHREADINFO`, states `B`/`CW`/`P`), but the tool reads it into the same views.

## Artifacts

javacore-1.txt … javacore-3.txt — IBM Semeru (OpenJ9) 21, `kill -3`, 5 s apart. Threads named like the traditional WebSphere pool (`WebContainer : N`).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → Thread samples**: the JVM column says OpenJ9; the platform profile suggestion is WebSphere.
3. **Threads**: the *State* column shows the javacore code in parentheses (e.g. `BLOCKED (B)`).
4. **Locks**: same cycle and pile-up as in the HotSpot case.

## What the tool shows

- Deadlock declared by the JVM between two `WebContainer` threads.
- Lock contention behind the order monitor.

## How to fix it

A single lock order. On WebSphere, also check the hung-thread messages (`WSVR0605W`) in `SystemOut.log`: they point to the same threads.

[← All examples](../README.md)
