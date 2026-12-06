# 06 · Waiting on class initialization (WebSphere / OpenJ9)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

The same `FeatureFlags` static initializer, on OpenJ9. Here the waiters are WAITING (`CW`) on an internal class-initialization lock, listed in the javacore's LOCKS section.

## Artifacts

javacore-1.txt … javacore-3.txt — IBM Semeru (OpenJ9) 21, `kill -3`.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: the class initialization finding, with the thread inside `<clinit>`.
3. **Threads**: the waiters are `WAITING (CW)`; compare with the RUNNABLE waiters of the HotSpot case.

## What the tool shows

- Class initialization wait: 4 `WebContainer` threads, one of them inside `<clinit>`.

## How to fix it

Same as HotSpot.

[← All examples](../README.md)
