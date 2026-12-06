# 04 · Logging serializing the requests

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`AuditLog` writes an audit line on every checkout through a `java.util.logging.StreamHandler` whose output is a slow network share. `StreamHandler.publish` is `synchronized`, so all request threads queue behind the one that is writing.

## Artifacts

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we don't know**: the hypothesis "The contention on com.exemple.audit.AuditLog$1 involves logging frames…".
3. **Locks**: the contended lock is the handler itself (`AuditLog$1`, the anonymous `StreamHandler`).
4. Open the holder: its stack goes through `java.util.logging.StreamHandler.publish` down to `AuditLog$SlowAuditStream.write`.

## What the tool shows

- Lock contention: 7 threads waiting for `com.exemple.audit.AuditLog$1`.
- Hypothesis *logging serializing threads* (rule `lock-de-log`).

## How to fix it

Use an asynchronous appender/handler with a bounded queue, write audit records to a local file and ship them separately, or lower the log volume on the hot path. The same pattern appears with Logback `FileAppender`, Log4j 2 sync appenders and JBoss LogManager.

[← All examples](../README.md)
