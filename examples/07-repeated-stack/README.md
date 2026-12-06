# 07 · Repeated stack

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`PaymentGatewayClient.awaitSettlement` polls the gateway every 500 ms until the payment settles. The gateway never answers, so one request thread sits on the same stack forever. It holds no lock and nobody waits for it, so only the comparison across samples reveals it.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, 5 s apart.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: "http-nio-8080-exec-1 kept the same stack (TIMED_WAITING) in 3 consecutive samples".
3. **Thread × sample matrix**: filter *Same stack = yes, active* (the idle threads also repeat their stack, so they are left out); only `http-nio-8080-exec-1` remains, and its row stays the same color in all columns. To see which threads pass through the application code, search for `com.exemple`.
4. Open the thread and look at **In the other samples**: same state, same top, CPU flat → waiting, not a hot loop (compare with **08-high-cpu-thread**).

## What the tool shows

- Repeated stack: `http-nio-8080-exec-1` (TIMED_WAITING) in 3 samples.

## How to fix it

Give the polling a deadline and a maximum number of attempts, and fail the request (or move the wait to an asynchronous callback).

[← All examples](../README.md)
