# 14 · Large retainer (heap dump)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

Two things hold most of the heap: `ImportJob` reads a whole import file into a `List` kept by a **local variable** of the `batch-import-1` thread, and `ProductCatalog` keeps every product in a **static** map that is never evicted.

## Artifacts

heap.hprof (~11 MB) — `jcmd <pid> GC.heap_dump`, HotSpot 21, `-Xmx48m`.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. Attach `heap.hprof` and click **Deep analysis** (needs Docker; the first run builds the MAT image). Wait for *done*.
3. **Overview → What we know**: "The thread batch-import-1 retains 2.6 MiB (33.4% of the heap)" and "jdk.internal.loader.ClassLoaders$AppClassLoader… retains 3.9 MiB (51% of the heap); not attributable to a thread".
4. **Memory → From memory to code**: the rows of `batch-import-1` show the `ArrayList` with the frame `ImportJob.run` — the method that keeps it.
5. **Memory → Largest retainers**: the class loader retains everything reachable from static fields. Its size comes from `ProductCatalog.PRODUCTS`; open **Leak suspects (MAT)** to see the path from the class loader down to the map.

## What the tool shows

- Large retainer attributed to the thread `batch-import-1` (~33%).
- Large retainer not attributable to a thread: the application class loader (~51%), which holds the static `ProductCatalog` map.

## How to fix it

Stream the import file instead of loading it all; bound the catalog with a cache (size/TTL) or load products on demand.

[← All examples](../README.md)
