# 21 · Class loader / metaspace leak

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`PluginLoader.reload` creates a new class loader for each reload and keeps the old ones referenced. Each loader defines its own proxy class, so the number of loaded classes and the metaspace keep growing until `OutOfMemoryError: Metaspace`.

## Artifacts

nmt-1.txt, nmt-2.txt — HotSpot 21, before and after 4 000 plugin reloads. Attach nmt-1 first.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Heap vs. native → Change between NMT collections**: the *Class* category grows (+~17 MiB).
3. **Classes** tile: the number of loaded classes (NMT) is far above what the application needs.
4. Two collections show the change; a third one later confirms the trend.

## What the tool shows

- Native memory growing: *Class* +~17 MiB (rule `nmt-cresce`).

## How to fix it

Close and drop old class loaders (and everything that references their classes: threads, `ThreadLocal`s, JDBC drivers, caches). Common in redeploys without restart.

[← All examples](../README.md)
