# 12 · Saturated thread pool (JBoss EAP)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

On EAP the io subsystem worker `default` serves requests with `default task-N` threads, shared by all deployments. The carrier service is down and `ShippingQuoteClient` has no timeout, so all 10 request threads hang in `readResponse` and new requests queue up. Nothing is "wrong" in any single thread dump line — the problem is that **every** worker is busy.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, EAP worker with 10 threads (`task-max-threads=10`).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. Tell the tool the pool size: in the Copilot chat, ask the agent to *configure the case with poolCapacity {"default task": 10}* (action `configure`). The rule only fires with a known capacity, because a dump does not say how big the pool is allowed to grow.
3. **Overview → What we know**: "Pool … with 10 threads (capacity entered: 10) and none idle".
4. **Threads**, group by stack: one group with all 10 workers in `ShippingQuoteClient.readResponse` — the same downstream call.

## What the tool shows

- Saturated pool: `default task` with 10 threads and none idle (one per sample).
- Repeated stack for every worker.

## How to fix it

Put a timeout (and a circuit breaker) on the downstream call. Increasing the pool only delays the saturation.

[← All examples](../README.md)
