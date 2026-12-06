# 03 · Lock contention (Spring Boot)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`PriceCache.priceOf` and `refreshFromRemote` are `synchronized`. One request refreshes the cache and, while holding the monitor, calls a slow pricing service (`PricingClient.fetchAllPrices`). Every other request that reads a price waits behind it. There is no deadlock: the holder is not waiting for anyone, it is just slow.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`, Tomcat thread names.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: "7 thread(s) waiting for the monitor com.exemple.catalog.PriceCache, held by http-nio-8080-exec-1 (TIMED_WAITING)".
3. **Locks**: one lock with seven red arrows pointing at it and one green arrow to the holder. The table shows status *contended*.
4. Click the holder. **Code involved** shows what it does while holding the lock: `PricingClient.fetchAllPrices` ← `PriceCache.refreshFromRemote` (the line `↳ holds the monitor com.exemple.catalog.PriceCache`).
5. **Thread × sample matrix**: the same rows stay red (BLOCKED) in all three samples.

## What the tool shows

- Lock contention: 7 threads waiting for `com.exemple.catalog.PriceCache`, held by `http-nio-8080-exec-1`, in 3 samples.
- Repeated stack for the holder and the waiters.

## How to fix it

Don't do I/O while holding a lock: fetch the prices outside the `synchronized` block and swap the map atomically (or use a cache with asynchronous refresh).

[← All examples](../README.md)
