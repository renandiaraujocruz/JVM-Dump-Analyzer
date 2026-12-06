# 15 · Floor after Full GC rising

**English** · [Português](README.pt-BR.md)

> Example case for JVM Dump Analyzer. The application code is fictitious (package `com.exemple`); the artifacts were produced by real JVMs.

## The problem

The same session leak as case 13, seen from the GC log. After each full GC (`Pause Full (System.gc())`) the heap that survives is a little bigger: 6 MB, 8 MB, 11 MB … 49 MB. Garbage would go back to the same floor; a leak keeps raising it.

## Artifacts

gc.log — `-Xlog:gc:file=gc.log:time,uptime,level,tags`, HotSpot 21 (G1), ~30 s.

## How to find it with the tool

1. Create a case, open **Artifacts** and drag the files of this folder in (or attach them by path — see [how to use the examples](../README.md#how-to-use-a-case)).
2. **Overview → What we know**: "The heap after a full GC rose over 21 consecutive collections (rising floor)".
3. **Heap vs. native → GC**: in the chart, the blue line (heap after GC) climbs steadily; the red dots are the Full GCs.
4. The *Floor after Full GC* tile shows **rising** in amber.

## What the tool shows

- Floor after Full GC rising (rule `gc-piso`).

## How to fix it

Find who retains the memory with histograms over time (case 13) and a heap dump (case 14). Note: a warming cache also raises the floor for a while — a leak never stops.

[← All examples](../README.md)
