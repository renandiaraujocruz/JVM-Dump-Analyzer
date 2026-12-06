# Examples

**English** · [Português](README.pt-BR.md)

A set of ready-made cases to get familiar with JVM Dump Analyzer. Each folder reproduces one of the problems listed in [What it can detect](../README.md#what-it-can-detect): it contains the artifacts you would collect in production (thread dumps, javacores, histograms, GC logs, NMT, a heap dump) and a README that walks you through finding the problem with the tool.

The application is fictitious: its classes live in the package `com.exemple` (orders, inventory, pricing, sessions…). The artifacts, however, are **real**: they were produced by real JVMs (HotSpot 21 / Eclipse Temurin and OpenJ9 21 / IBM Semeru) running that code, and collected with the JVM's own tools (`jstack -l`, `jcmd`, `kill -3`). Thread names imitate each application server (Tomcat in Spring Boot, Undertow in JBoss EAP, WebContainer in WebSphere), so the tool picks the matching platform profile.

When the same problem looks different on different stacks, there is one folder per stack, with the stack in parentheses.

## How to use a case

1. Open the canvas (or run it standalone with `./jda.ps1` / `./jda.sh`) and click **＋ New case**. Naming it after the folder helps.
2. In **Artifacts**, either drag in the files of the folder (**Upload files**), or use **Use from a folder on your computer**: allow the `examples` folder once, open the case folder, check the files (the READMEs are recognized as not being artifacts) and click **Attach**. With `./jda-docker.ps1` (no arguments) the `examples` folder is already shared and offered with one click.
3. Follow the case's README: it says where to look and what you should see.

Two cases need an extra step:
- **12 · Saturated thread pool**: the rule needs the pool capacity, which a dump doesn't contain. Ask the agent to configure the case (`poolCapacity`), as the README explains.
- **14 · Large retainer**: the heap dump needs **Deep analysis**, which uses Docker (Eclipse MAT in a container).

## Cases

Numbers match the findings listed in the main README; every case has an automatic finding (21 through finding 17, in the *Class* category).

| # | Case | What it shows | Artifacts | Found by |
|---|---|---|---|---|
| 01 | [Deadlock (Spring Boot)](<01-deadlock (Spring Boot)/README.md>) | Two request threads take two monitors in opposite order | 3 jstack | rule `deadlock` |
| 01 | [Deadlock (JBoss EAP)](<01-deadlock (JBoss EAP)/README.md>) | Same deadlock with `ReentrantLock` (needs `-l`) | 3 jstack | rule `deadlock` |
| 01 | [Deadlock (WebSphere OpenJ9)](<01-deadlock (WebSphere OpenJ9)/README.md>) | Same deadlock in OpenJ9 javacores | 3 javacores | rule `deadlock` |
| 02 | [Inferred wait cycle](<02-inferred-wait-cycle/README.md>) | Deadlock in dumps whose deadlock report was cut off | 3 jstack | rule `ciclo` |
| 03 | [Lock contention (Spring Boot)](<03-lock-contention (Spring Boot)/README.md>) | Requests queue behind a cache refreshed while holding its lock | 3 jstack | rule `contencao` |
| 03 | [Lock contention (JBoss EAP)](<03-lock-contention (JBoss EAP)/README.md>) | Same contention on the shared EAP worker pool | 3 jstack | rule `contencao` |
| 04 | [Logging serializing requests](<04-logging-serializing-requests/README.md>) | A synchronous log handler on a slow disk | 3 jstack | rule `lock-de-log` |
| 05 | [Wait with no known holder](<05-wait-without-known-holder/README.md>) | Threads parked on a `ReentrantLock` in dumps without `-l` | 3 jstack | rule `sem-detentora` |
| 06 | [Class initialization wait (HotSpot)](<06-class-initialization-wait (HotSpot)/README.md>) | I/O inside a static initializer | 3 jstack | rule `class-init` |
| 06 | [Class initialization wait (WebSphere OpenJ9)](<06-class-initialization-wait (WebSphere OpenJ9)/README.md>) | Same, in OpenJ9 javacores | 3 javacores | rule `class-init` |
| 07 | [Repeated stack](<07-repeated-stack/README.md>) | A request polling a gateway that never answers | 3 jstack | rule `stack-repetida` |
| 08 | [High CPU thread](<08-high-cpu-thread/README.md>) | An exponential discount calculation | 3 jstack | rule `cpu` |
| 09 | [Blocked event loop (Spring Boot WebFlux)](<09-blocked-event-loop (Spring Boot WebFlux)/README.md>) | Blocking DAO called on a Reactor Netty event loop | 3 jstack | rule `event-loop-bloqueado` |
| 09 | [Blocked event loop (JBoss EAP)](<09-blocked-event-loop (JBoss EAP)/README.md>) | Blocking work on an Undertow XNIO I/O thread | 3 jstack | rule `event-loop-bloqueado` |
| 10 | [Busy Finalizer](<10-busy-finalizer/README.md>) | A slow `finalize()` blocking the Finalizer thread | 3 jstack | rule `finalizer` |
| 11 | [Single Spring scheduler thread](<11-single-spring-scheduler-thread/README.md>) | A long `@Scheduled` job holding `scheduling-1` | 3 jstack | rule `scheduling-unico` |
| 12 | [Saturated thread pool (Spring Boot)](<12-saturated-thread-pool (Spring Boot)/README.md>) | All Tomcat workers stuck on a downstream call without timeout | 3 jstack | rule `pool-saturado` |
| 12 | [Saturated thread pool (JBoss EAP)](<12-saturated-thread-pool (JBoss EAP)/README.md>) | Same on the EAP `default task` pool | 3 jstack | rule `pool-saturado` |
| 12 | [Saturated thread pool (WebSphere OpenJ9)](<12-saturated-thread-pool (WebSphere OpenJ9)/README.md>) | Same on the WebContainer pool | 3 javacores | rule `pool-saturado` |
| 13 | [Class growing between histograms](<13-class-growing-between-histograms/README.md>) | User sessions that are never removed | 3 histograms | rule `crescimento` |
| 14 | [Large retainer](<14-large-retainer/README.md>) | A thread and a static map holding most of the heap | heap dump | rule `retido` (MAT) |
| 15 | [Floor after Full GC rising](<15-floor-after-full-gc-rising/README.md>) | The session leak seen in the GC log | GC log | rule `gc-piso` |
| 16 | [Largest native memory area](<16-largest-native-memory-area/README.md>) | Direct buffers outside the heap | 1 NMT | rule `nmt` |
| 17 | [Native memory growing](<17-native-memory-growing/README.md>) | The process grows but the heap doesn't | 2 NMT | rule `nmt-cresce` |
| 18 | [Heap close to the limit](<18-heap-close-to-the-limit/README.md>) | Live set near `-Xmx` | GC log + NMT | rule `heap-perto-limite` |
| 19 | [GC overhead](<19-gc-overhead/README.md>) | About a third of the time in GC pauses | GC log | rule `gc-sobrecarga` |
| 20 | [Thread leak](<20-thread-leak/README.md>) | A new thread per notification | 2 jstack + 2 NMT | rules `threads-crescem` and `nmt-cresce` |
| 21 | [Class loader leak](<21-classloader-leak/README.md>) | Old plugin class loaders never released | 2 NMT | rule `nmt-cresce` (Class) |
| 22 | [-Xmx larger than the container limit (WebSphere OpenJ9)](<22-heap-larger-than-container-limit (WebSphere OpenJ9)/README.md>) | 512 MiB heap in a 256 MiB container | javacore | rule `xmx-limite` |

Other items of the main README are covered by these cases: *who retains memory and in which code* (14), *the process grows but the heap doesn't* (17), *where threads pile up* (03, 04, 12) and *bottlenecks by thread role* (09, 11, 12).

Besides the finding each case is about, you will also see secondary findings that are true for the same data (for example, "repeated stack" for threads stuck in a deadlock). That is expected: the rules observe; the conclusion is yours. The OpenJ9 cases (01, 06, 12) also show `xmx-limite`: they were collected with `-Xmx256m` in a 256 MiB container, which is true.

## How the artifacts were generated

Everything needed to regenerate them is in [`_source/`](_source):

- `src/com/exemple/…` — the fictitious application, one class per problem (`OrderService`, `PriceCache`, `AuditLog`, `FeatureFlags`, `SessionRegistry`, `BlobBuffers`…), and `com.exemple.demo.ScenarioMain`, the launcher that sets up each scenario. Its frames (`ScenarioMain.lambda$main$…`) appear at the bottom of some stacks.
- `generate.sh` — starts each scenario in a container, waits for the problem to settle and collects the artifacts with the JVM tools.
- `validate.mjs` — loads every case into a throwaway data folder and prints the findings, to check that each case still shows its problem.

```sh
# from the repository root
docker run --rm -v "$PWD/examples:/out" -w /out eclipse-temurin:21-jdk bash _source/generate.sh hotspot
docker run --rm --memory=256m -v "$PWD/examples:/out" -w /out ibm-semeru-runtimes:open-21-jdk bash _source/generate.sh openj9
docker run --rm -v "$PWD:/w:ro" -w /w node:22-alpine node examples/_source/validate.mjs
```

Pass a folder name as the second argument of `generate.sh` (or the first of `validate.mjs`) to work on a single case. Only case 02 was edited after collection: its dumps were cut right before the deadlock report, on purpose, to reproduce a dump copied from a log whose end was lost.
