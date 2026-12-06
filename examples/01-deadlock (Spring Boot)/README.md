# 01 · Deadlock (Spring Boot)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`OrderService.placeOrder` takes the order lock and then the stock lock; `InventoryService.restock` takes them in the opposite order. Two request threads end up waiting for each other forever, and three more requests pile up behind the order lock.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`, 5 s apart. Threads named like embedded Tomcat (`http-nio-8080-exec-N`).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: the first item is the deadlock declared by the JVM, present in the 3 samples.
3. **Locks**: the *Wait cycles* box shows `http-nio-8080-exec-1 → http-nio-8080-exec-2 → (back to the start)`. In the graph, both threads have a red border.
4. Click each thread in the cycle. In **Code involved**, the `↳ holds the monitor` lines show the order in which each one took the locks: `OrderService.placeOrder` → `InventoryService.reserveStock` vs. `InventoryService.restock` → `OrderService.cancelOrder`.
5. **Threads**, filter *Locks = waiting for a lock*: the other workers are BLOCKED behind the same monitor, so the pool drains.

## What the tool shows

- Deadlock declared by the JVM between `http-nio-8080-exec-1` and `-2` (3 samples).
- Lock contention: 4 threads waiting for the monitor held by `http-nio-8080-exec-1`.
- Repeated stack for the blocked workers.

## How to fix it

Always take the locks in the same order (e.g. stock before order), or replace the nested `synchronized` blocks with a single lock or `tryLock` with a timeout.

[← All examples](../README.md)
