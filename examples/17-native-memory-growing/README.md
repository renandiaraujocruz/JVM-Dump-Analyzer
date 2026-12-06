# 17 · Native memory growing (the process grows but the heap doesn't)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

Between the two collections, `BlobBuffers` allocates 96 MiB more of direct buffers. The Java heap does not change at all; only the native *Other* category grows. This is the classic "the container keeps getting OOM-killed but the heap is fine" case.

## Artifacts

nmt-1.txt, nmt-2.txt — two NMT summaries a few seconds apart. **Attach nmt-1 before nmt-2**: NMT has no timestamp, so the tool orders the collections by file date and then by attachment order.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: "Between nmt-1.txt and nmt-2.txt, the native category Other went from 16 MiB to 112 MiB (+96 MiB)".
3. **Heap vs. native → Change between NMT collections**: *Other* is highlighted; *Java Heap* stays the same.

## What the tool shows

- Native memory growing: *Other* +96 MiB (rule `nmt-cresce`).
- Largest native area: *Other*.

## How to fix it

Same as case 16. Two collections show a change, not a trend: collect a third one later to confirm it keeps growing.

[← All examples](../README.md)
