# 09 · Blocked event loop (JBoss EAP)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

On EAP/WildFly, Undertow's XNIO I/O threads (`default I/O-N`) are event loops: they must hand blocking work to the `default task` workers. Here a handler runs the blocking DAO on `default I/O-3`.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21. I/O threads named like Undertow/XNIO on EAP (`default I/O-N`).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → Platform profile**: JBoss EAP / WildFly; `default I/O-*` threads get the role *event-loop* ("XNIO I/O thread: must not block").
3. **Overview → What we don't know**: the blocked event loop hypothesis for `default I/O-3`.

## What the tool shows

- Hypothesis: blocked event loop `default I/O-3`.

## How to fix it

In an Undertow `HttpHandler`, call `exchange.dispatch(...)` before doing blocking work (or use a servlet, which already runs on the worker pool).

[← All examples](../README.md)
