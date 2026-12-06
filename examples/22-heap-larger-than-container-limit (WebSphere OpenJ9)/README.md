# 22 · -Xmx larger than the container limit (WebSphere / OpenJ9)

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

The JVM is allowed to grow its heap to 512 MiB, but the container only has 256 MiB. Long before the heap is full, the kernel kills the process (OOM killer) — with no `OutOfMemoryError` and no heap dump.

## Artifacts

javacore.txt — IBM Semeru (OpenJ9) 21 running in a container with `--memory=256m` and `-Xmx512m`.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Heap vs. native → Memory in the javacore**: total, in-use and free heap. The heap is still small (~17 MiB), but nothing stops it from growing to 512 MiB.
3. The javacore's command line (section `1CICMDLINE`) shows `-Xmx512m`.
4. **Container limits (cgroup)**: *Memory Limit* is 268 435 456 bytes (256 MiB), also shown in readable units.
5. Compare: the heap limit alone is twice the container memory, before counting native memory.

## What the tool shows

- **`-Xmx` above the container limit** (rule `xmx-limite`): the heap may grow to 512 MiB in a 256 MiB container — 200% of the limit, before counting native memory.
- The javacore's cgroup section shows the 256 MiB limit next to the heap figures.

## How to fix it

Size `-Xmx` below the container limit, leaving room for native memory (threads, classes, JIT, direct buffers), or use `-XX:MaxRAMPercentage` so the heap follows the container.

[← All examples](../README.md)
