# 09 · Blocked event loop (Spring Boot WebFlux)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

A reactive handler (`ProductHandler.getProduct`) calls a blocking DAO (`LegacyInventoryDao.findStock`) directly on the event loop. An event loop serves many connections; while `reactor-http-nio-3` is blocked, every request assigned to it waits.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21. Event loop threads named like Reactor Netty (`reactor-http-nio-N`).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → Platform profile**: Spring Boot (automatic suggestion). The `reactor-http-nio-*` threads get the role *event-loop*.
3. **Overview → What we don't know**: "Event loop thread reactor-http-nio-3 is TIMED_WAITING outside the selector…".
4. **Threads**, filter *Role = event-loop*: three are idle, one is inside `ProductHandler`.

## What the tool shows

- Hypothesis: blocked event loop `reactor-http-nio-3` (one per sample).

## How to fix it

Move the blocking call off the event loop: `Mono.fromCallable(...).subscribeOn(Schedulers.boundedElastic())`, or use a reactive driver (R2DBC, WebClient).

[← All examples](../README.md)
