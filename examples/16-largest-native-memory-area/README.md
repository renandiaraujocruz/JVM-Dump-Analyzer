# 16 · Largest native memory area

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

`BlobBuffers` keeps 112 MiB of direct `ByteBuffer`s for uploads. Direct buffers live **outside** the Java heap, so the heap looks fine while the process RSS is much larger than `-Xmx`. NMT counts them under the *Other* category.

## Artifacts

nmt-summary.txt — `jcmd <pid> VM.native_memory summary`, HotSpot 21 started with `-XX:NativeMemoryTracking=summary`.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: "Largest committed native area (NMT, outside the Java heap): Other with 112 MiB…".
3. **Heap vs. native → Breakdown (NMT)**: *Java Heap* is 256 MiB, but *Other* is the largest native slice.
4. **Cross-checks**: native outside the heap compared with the total tracked.

## What the tool shows

- Largest native area: *Other* with 112 MiB (rule `nmt`).

## How to fix it

Cap direct memory with `-XX:MaxDirectMemorySize`, release buffers after use (or pool them), and size the container for heap + native.

[← All examples](../README.md)
