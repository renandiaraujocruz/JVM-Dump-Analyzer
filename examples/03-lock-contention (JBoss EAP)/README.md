# 03 · Lock contention (JBoss EAP)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

The same `PriceCache` contention on an EAP request pool. On EAP the `default task` pool is shared by every deployment of the server (`task-max-threads` in the io subsystem), so a single slow lock can starve other applications too.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`, EAP thread names (`default task-N`).

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → Platform profile**: JBoss EAP / WildFly; the threads get the role *request-worker*.
3. **Threads**, group by stack: one group of 7 BLOCKED threads with the same top frame.
4. Follow the same path as the Spring Boot case: Locks → holder → Code involved.

## What the tool shows

- Lock contention: 7 threads waiting for `com.exemple.catalog.PriceCache`, held by `default task-1`.

## How to fix it

Same as Spring Boot. Also check whether the pool size (`task-max-threads`) hides the problem by just adding more threads to wait.

[← All examples](../README.md)
