# 06 · Waiting on class initialization (HotSpot)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`FeatureFlags` loads its flags from a remote config server inside its static initializer. The first thread that touches the class runs `<clinit>` (and hangs on the remote call); every other thread that uses `FeatureFlags` waits for the initialization to finish. Note that JDK 21 shows these waiters as **RUNNABLE** with the line `- waiting on the Class initialization monitor for …`.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: "4 thread(s) waiting for a class to be initialized; http-nio-8080-exec-1 is inside <clinit>".
3. **Threads**: four RUNNABLE threads with almost no CPU — RUNNABLE here does not mean working.
4. Open `http-nio-8080-exec-1`: the stack goes through `FeatureFlags.<clinit>` → `loadFromConfigServer`.

## What the tool shows

- Class initialization wait: 4 threads, with `http-nio-8080-exec-1` inside `<clinit>`.

## How to fix it

Don't do I/O in static initializers. Load the configuration lazily with a timeout, or at startup before accepting traffic. If `<clinit>` throws, the class becomes unusable (`NoClassDefFoundError`) until restart.

[← All examples](../README.md)
