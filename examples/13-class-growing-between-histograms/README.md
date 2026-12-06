# 13 · Class growing without going back down

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`SessionRegistry` adds a `UserSession` on every login and never removes it on logout or timeout. Histograms are cheap (no heap dump needed) and, taken over time, show what keeps growing.

## Artifacts

histo-1.txt … histo-3.txt — `jcmd <pid> GC.class_histogram` (HotSpot 21), 8 s apart. This command runs a full GC first, so only live objects are counted.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: the growth findings point to `byte[]` and `String` first — the JDK types the sessions are made of. That is normal: primitive arrays almost always lead.
3. **Memory → Classes**: set *Package starts with* `com.exemple.` and check *only those that grow in every sample*. `com.exemple.session.SessionRegistry$UserSession` appears, growing in every histogram (7 500 → 19 500 → 31 500 instances).
4. Sort by *Δ instances*: `UserSession` grows in step with `byte[]` and `ConcurrentHashMap$Node`, which is the shape of a map that only grows.

## What the tool shows

- Class growing without going back down: `byte[]` (+~55 MiB), `java.lang.String`, `Object[]`.
- In the table: `SessionRegistry$UserSession` growing in all 3 histograms.

## How to fix it

Remove sessions on logout and expire them on timeout (or use a cache with a size/TTL bound). To prove *who* keeps them alive, take a heap dump and use *Deep analysis* (see **14-large-retainer**).

[← All examples](../README.md)
