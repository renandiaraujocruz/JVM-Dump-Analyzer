# 18 · Heap close to the limit

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

A report cache keeps about 50 MiB live in a 64 MiB heap, while requests keep allocating short-lived data. There is no automatic finding for this: it is something you read in the **Heap vs. native** view.

## Artifacts

gc.log and nmt-summary.txt — HotSpot 21, `-Xmx64m`, ~50 MiB kept live by a report cache.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Heap vs. native → Key figures**: *Heap in use* (from the GC log) is close to *Heap limit (-Xmx)* (from NMT: Java Heap reserved = 64 MiB).
3. **Heap: in use × committed × limit**: the blue bar almost reaches the gray one.
4. **GC**: thousands of pauses in ~15 s (overhead around 36%), and the heap after each GC never drops much — there is little free space to work with.

## What the tool shows

- **Heap close to its size** (rule `heap-perto-limite`): after each GC the heap never drops below ~52 MiB, 81% of the 64 MiB heap.
- **GC overhead** (rule `gc-sobrecarga`): pauses take about a third of the time — the consequence of so little free room.
- The *Heap before and after each GC* chart shows the floor flat and close to the heap size.
- NMT: largest native area is *GC* (the collector's own structures).

## How to fix it

Either the heap is too small for the live set (raise `-Xmx` and the container limit together) or the cache is too big (bound it). An `OutOfMemoryError` is the next step if nothing changes.

[← All examples](../README.md)
