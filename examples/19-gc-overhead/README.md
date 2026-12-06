# 19 · GC overhead

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

With most of a small heap live, G1 has to collect constantly to make room for new allocations. The application spends a large share of its time in GC pauses instead of serving requests.

## Artifacts

gc.log — HotSpot 21 (G1), `-Xmx48m`, ~36 MiB live, ~12 s.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Heap vs. native → Key figures**: *GC overhead* is about 35% — more than a third of the log period spent in pauses.
3. **GC log** section: number of pauses, total pause time and longest pause.
4. In the chart, pauses are packed together and the heap after GC stays high.

## What the tool shows

- **GC overhead** (rule `gc-sobrecarga`): pauses add up to about 35% of the log period.
- **Heap close to its size** (rule `heap-perto-limite`) too: the floor is ~79% of the heap, which is why the GCs are so frequent.

## How to fix it

Give the live set room (larger heap) or reduce it. Above ~98% overhead the JVM throws `OutOfMemoryError: GC overhead limit exceeded` (Parallel GC).

[← All examples](../README.md)
