# JVM Dump Analyzer (canvas)

**English** · [Português](README.pt-BR.md)

A Copilot canvas for analyzing artifacts from HotSpot and OpenJ9 JVMs: thread dumps (jstack, jcmd, kill -3), javacores, class histograms, GC logs, NMT, `Thread.dump_to_file` JSON and heap dumps (HPROF and PHD).
You or the agent attach the files; the analysis runs locally and the results are kept per case.
The views are designed so that you can reach the same understanding as the agent **from the canvas alone**.

It works on its own and doesn't depend on the `spec-council` skill. The exported evidence package can be handed to it.

The interface is available in English and Portuguese (see [Languages](#languages-i18n)).

## What it can detect

Every item below has a ready-made case in [`examples/`](examples/README.md), with real artifacts and a step-by-step guide.

### Automatic findings

The rules in `analysis/rules.mjs` produce findings on their own. Each one says what was observed, what was searched for and not found, what would refute it, and its limits.

**Hangs and locks** (thread dumps or javacores)
1. **Deadlock declared by the JVM**, with the threads involved and how many samples it appears in.
2. **Inferred wait cycle**: threads waiting for each other without the JVM declaring a deadlock (hypothesis).
3. **Lock contention**: N threads waiting for a monitor or synchronizer, with the holding thread and what it is running.
4. **Logging serializing the application**: the contention involves logging frames, such as a synchronous appender (hypothesis).
5. **Wait with no known holder**: several threads wait for a lock that no thread appears to hold. Usually a dump without `-l`, or a lock released in the meantime. When the dump already has `-l`, the next step no longer asks for `jstack -l`.
6. **Waiting on class initialization**: threads stuck waiting for a `<clinit>`, with the thread that is inside it.

**Threads and CPU** (two or more samples)

7. **Repeated stack**: the same thread with the same stack in consecutive samples, pointing to a stuck thread or a hot loop. Running threads, request workers and threads waiting on a lock another thread holds get one finding each; threads that only wait (schedulers, timers, housekeeping daemons) are grouped into a single observation. Idle shapes (NIO selectors holding their own monitors, acceptors in `socketAccept`, JDK 8 `TimerThread` and JBoss `EnhancedQueueExecutor` workers waiting for work) are not counted, unless another thread waits for a lock they hold.
8. **CPU usage**: threads with a high ΔCPU (200 ms or more) between the first and the last sample.
9. **Blocked event loop** (Netty/Reactor/WebFlux): an event loop thread outside the selector, running something blocking (hypothesis).
10. **Busy Finalizer**: objects with `finalize()` piling up (hypothesis).
11. **Spring scheduler with a single thread**: only `scheduling-1` exists and it is busy, so every `@Scheduled` task waits for it (hypothesis).
12. **Saturated pool**: every thread in the pool is busy. Only appears when you enter the pool capacity in the case.

**Memory**

13. **Class growing without going back down**: across histograms, a class grows by 1 MiB or more (or 10% or more of the total) and never drops. A leak candidate.
14. **Large retainer**: an object holds 5% or more of the heap. The finding says whether it is held by a thread or by a static field (needs an HPROF heap dump analyzed by MAT).
15. **Floor after Full GC rising**: the heap left after each Full GC keeps increasing, the classic sign of a leak (needs a GC log).
16. **Largest native memory area** outside the Java heap (needs NMT).
17. **Native memory growing** between two NMT collections (for example Thread, Class/Metaspace or Internal).
18. **Heap close to its size**: in the last quarter of the GC log, the heap never drops below 75% of its size after a GC, so little room is left between collections (needs a GC log).
19. **GC overhead**: GC pauses add up to 10% or more of the period covered by the GC log.
20. **Thread count growing** across thread dumps (by 20 threads and 25% or more), with the thread names that grew the most. A thread leak candidate.
21. **Class loader leak**: shows up as native memory growing in the *Class* category (finding 17), next to the loaded class count in Heap vs. native.
22. **`-Xmx` above or close to the container limit**: the heap may grow to 85% or more of the container memory (or heap + native memory already past it), so the kernel may kill the process without an OutOfMemoryError. The limit comes from the javacore's cgroup section or the GC log (`-Xlog:os+container`); `-Xmx` from the javacore, NMT or GC log (`Heap Max Capacity` on JDK 17+, `-XX:MaxHeapSize` in the JDK 8 header).
23. **Container at its memory limit**: the javacore's cgroup counters say the container reached or came close to its limit, or its usage is at 90% or more of it (no example case: the counters only move when the limit is hit).
24. **Many timers**: 20 or more live `java.util.Timer` threads in the last sample. Each Timer keeps one thread for its whole life; dozens usually mean one timer per connection, request or redeploy. The next step points to the OQL example "Live timers and what references them".

### What the views help you investigate

- **Who retains memory, and in which code**: "From memory to code" follows object → frame → thread.
- **Heap close to the limit**: compares heap in use, committed and `-Xmx`, and charts the heap before and after each GC.
- **The process grows but the heap doesn't**: Heap vs. native separates the Java heap from the JVM's native memory and shows what is left out (JNI, glibc).
- **GC overhead**: time in pauses, long pauses and frequent Full GCs.
- **Thread and classloader leaks**: thread and loaded class counts side by side in samples and NMT collections.
- **Container limits**: the javacore's cgroup section next to the heap figures.
- **Where threads pile up**: flame graph and grouping by stack.
- **Bottlenecks by thread role**: HTTP workers, executors and JDBC pools, classified by the JBoss EAP, WebSphere, Spring Boot or generic profiles.

### Limits

- A single sample can't tell a momentary wait from a hang. That takes 3 dumps 5–10 s apart.
- PHD (OpenJ9) has no references, so it shows no retained memory and doesn't link objects to threads.
- NMT doesn't see memory used by native libraries.
- The rules produce observations and hypotheses, never confirmations. Confirming is up to you, based on the evidence.

## Where things live

| Item | Location |
|---|---|
| Extension | `<copilot-home>/extensions/jvm-dump-analyzer/` (`<copilot-home>` = `COPILOT_HOME` or `~/.copilot`) |
| Private data | `<copilot-home>/extension-data/jvm-dump-analyzer/` (cases, results, queue, panels, log) |
| Originals attached by path | where they already are; they are read without changes and nothing is written next to them |

The extension only starts when the canvas is opened for the first time or when one of its actions is called (`extension.json`).

## Installation

Clone the repository into the Copilot extensions folder and reload the extensions (or restart Copilot):

```powershell
git clone https://github.com/renandiaraujocruz/JVM-Dump-Analyzer "$env:USERPROFILE\.copilot\extensions\jvm-dump-analyzer"   # Windows
```
```sh
git clone https://github.com/renandiaraujocruz/JVM-Dump-Analyzer ~/.copilot/extensions/jvm-dump-analyzer               # Linux / macOS
```

If `COPILOT_HOME` is set, use `$COPILOT_HOME/extensions/jvm-dump-analyzer`. There are no dependencies to install: the Copilot runtime provides the SDK. Deep analysis uses Docker or, for PHD, a local jdmpview configured by the user. To update, run `git pull` in the same folder.

## Workflow in the interface

1. **Artifacts**: two ways to add files. **Upload files** (drag or choose; the canvas keeps a copy) works anywhere with no setup. **Use from a folder on your computer** browses the allowed folders, shows the type detected for each file and attaches the checked ones without copying them — best for large heap dumps. Text formats are triaged right away; heap dumps have a **Deep analysis** button. Reports Eclipse MAT already produced (the Leak Suspects, System Overview or Top Components `.zip`, or any other MAT HTML report) can be attached too: the canvas reads the text of each section, masked, with no `.hprof` needed. Any other `.zip` must be extracted first.
   In **Deep analysis** of an HPROF, pick the **MAT mode**: **quick** (default) produces only what the canvas queries (histogram, dominators, threads and objects referenced by frames); **full** adds MAT's standard reports. Measured reference: a 1.7 GB dump with 22 million objects took about 6 min in quick (Xmx 2g) and about 19 min with the standard reports (Xmx 8g). Full suggests an Xmx of 2.5× the dump (quick, 1.2×): with 2g that dump's standard reports did not finish in 35 min; with 4g and the indexes reused they took 23 min, 16 of them in Top Components. Asking for full after quick reuses the indexes and does not re-index.
2. **Overview**: what we know, what we don't know, what these artifacts don't tell, and the next step. It also shows samples, coverage and the platform profile (JBoss EAP, WebSphere, Spring Boot or generic).
3. **Threads**: filters, sorting, search inside stacks and grouping by stack. The thread detail shows the frames, locks, links and the same thread in the other samples.
4. **Locks**: graph and table. Separates the deadlock declared by the JVM from the inferred cycle.
5. **Memory**: classes (with Δ between histograms), dominators and **memory to code** (object → frame → thread, with a typed link). **MAT reports** shows the sections of imported reports or of those produced in full mode; sections that may quote the command line, system properties or String contents stay closed, are marked sensitive and never go to the agent. **OQL query** queries heap objects with MAT's language (see [OQL queries](#oql-queries)).
6. **Findings**: all of them follow the same evidence contract. They can be reviewed, opened with **See evidence** and exported.

Extra views:
- **Thread × sample matrix**
- **Flame graph** (top-down and bottom-up)
- **Heap vs. native**: key figures per source (heap dump, histogram, thread dump, GC log, NMT, javacore), heap in use × committed × limit, NMT breakdown, cross-checks, change between NMT collections, GC pauses and what the case's artifacts don't measure, with the commands to collect them. NMT collections are ordered by the file's modification date. GC log: JDK 9+ unified logging (`-Xlog:gc`, including G1 with several causes in parentheses) and the JDK 8 format (`-Xloggc` with `-XX:+PrintGCDetails` and `-XX:+PrintGCDateStamps` and/or `-XX:+PrintGCTimeStamps`; Parallel, CMS and G1, including multi-line G1 details and numbers with a decimal comma). On JDK 8, initial mark and remark count in the pause time but not in the heap chart; concurrent phases are left out; with dates only, time counts from the first pause; `-Xmx` comes from `-XX:MaxHeapSize` in the «CommandLine flags» line; NMT: `summary` and `summary.diff`.
- **Settings** (where the canvas runs, allowed folders, MAT Xmx, upload limit, language, environment health, cases and log)

Every field has an ⓘ. Hovering shows a summary; clicking shows the detail (what it is, how to read it, expected value, pitfall, source, and what the data does **not** prove). The texts live in `ui/help.en.json` and `ui/help.pt-BR.json`.

Tables, the lock graph, the matrix, the flame graph, the GC chart and text blocks have an **⤢ Expand** button that opens the panel full screen. To close it, use **Close** or Esc. The panel stays expanded after sorting or filtering.

Threads, locks, objects and classes mentioned in one view link to the view that explains them: a lock address opens it in **Locks**, a heap object opens it in **Memory** (filling in **Search the heap**), a class filters the class table, and a thread opens its detail. Heap dump threads are matched to thread samples by name only; when the name isn't in the sample, the canvas says so instead of opening another thread.

The columns of every table can be resized: drag the right edge of the header, or focus the handle and use ←/→ (16 px per press). Double-clicking the handle restores the automatic widths. Widths are kept per view and table while the canvas is open, including after paging, filtering or switching views. Tables are paginated with page numbers; changing pages in the heap tables reloads only that table, so the window doesn't jump.

In narrow panels, the arrows at the ends scroll the horizontal menu. Thread details cover part of the view without blocking the selection of other rows in the remaining strip. Searches keep focus and cursor position across updates.

- **Lock graph:** −/+ zoom, clickable legend and a limit of 80, 200, 500 or all nodes of each type. Cycles and contended locks come first; the totals report threads, locks and connections hidden by filters or the cutoff. The limit can hide evidence: select **all** and turn the legend back on for an uncut view. The table has independent per-column filters, combined before pagination.
- **Matrix:** thread/frame search, pool and same-stack filters, clickable state legend, zoom and a limit of 100, 400, 1000 or all threads. Filters apply to the whole set, before the visual cutoff.
- **Flame graph:** selectable width with horizontal scrolling, a **Parent stack** button, a clickable path of ancestors and a full reset. Width counts threads, not CPU time.
- **Container:** memory in bytes is also shown in readable units, keeping the original value and no-limit markers.

The theme follows VS Code (light, dark or high contrast), so there is no theme switch.

### Languages (i18n)

The canvas and the server's texts (rule findings, overview, notes, errors and replies to the agent) are available in **English (en)** and **Portuguese (pt-BR)**. By default the language follows VS Code; languages without a translation fall back to English. **Settings → Language** pins a language; the choice also applies to what the agent receives.

How it works:
- The translation key is the Portuguese text itself (gettext style), since Portuguese is the project's source language; values go in as `{0}`, `{1}`. In the canvas: `_t('Texto')` or ``_t`Texto com ${valor}` ``. On the server: `tr` with the same syntax (`i18n/server.mjs`).
- On the server, `tr` creates messages that are only turned into text when a response is sent, in each request's language (`X-JDA-Locale` header). That way the case model, which is cached, serves both languages, and findings show up translated even for old cases.
- Files written to disk are always in pt-BR. When analysis results are read back, known fixed phrases become translatable again.
- Catalogs: `i18n/en.json` (interface and server) and `ui/help.<language>.json` (ⓘ help).
- Thread names, frames, classes and the dumps' own content are never translated.

To add a language: add its code to `LOCALES`, `LOCALE_NAMES` and `normalizeLocale` (`i18n/core.mjs`), create `i18n/<code>.json` with the same keys as `en.json`, create `ui/help.<code>.json`, and allow both files in the `STATIC`/`I18N_STATIC` lists in `app/http.mjs`. A key without a translation falls back to Portuguese.

### Guided questions and answers

Use **Ask the agent** at the bottom of the canvas. The button sends your question to the conversation that opened the panel, through the Copilot SDK's `session.send`. You are warned about model usage before sending. The automatic context only contains the IDs of the case, panel, view, sample and selection — no HTML, screenshots, revealed values or settings. The question goes through masking; even so, don't paste secrets.

The agent replies with the **`present_answer`** action, with `caseId`, `questionId`, `answer` and `steps`. Each step gives `view`, `target`, `text` and, when needed, `ref`, `snapshotId`, `frameIndex` (zero-based) or `expand`. Targets are semantic: lock graph/table, thread table, matrix, flame graph, memory summary, container limits, thread, lock, finding or frame. `panel` uses a panel's exact title; `control` uses the exact accessible label. CSS selectors and scripts are not accepted.

The canvas navigates, scrolls to the target and draws a highlight without blocking clicks. The guide starts at the first step, **paused**. Use **Previous/Next**, **Play**, **Pause**, **Resume step** and **Stop guide**. Playback waits `durationMs` per step (7 s by default; 2–60 s), pauses when the canvas is hidden or you explore the view, and ends at the last step. Unavailable targets show a warning and pause. Answers without a walk-through use `steps: []`.

The last question and presentation for each case/panel are stored in `extension-data/jvm-dump-analyzer/cases/<caseId>/assistance/<instanceId>.json`, with atomic writes and locking. A new question replaces the previous one for that case/panel; answers tied to old questions or another panel are rejected. Reopening the panel keeps the answer and restarts the presentation paused, without automatically replaying the walk-through. Discarding the case also removes its questions and answers, within the existing preview and confirmation. This integration only uses the Copilot SDK contract; a standalone browser without a connected session reports an error instead of pretending it sent the question.

## Agent actions

| Action | What it does |
|---|---|
| `create_case` | Creates a case |
| `list_cases` | Lists the cases |
| `add_artifact` | Attaches a file by path, only inside the folders the user allowed |
| `analyze` | `triagem` (immediate triage) or `aprofundar` (deep analysis with MAT); for HPROF, `matMode` `rapido` (quick, default) or `completo` (full) |
| `run_oql` | Queues an OQL query over an HPROF already deepened (no re-indexing) |
| `get_oql` | Lists the case's OQL queries and the examples; with `jobId`, the paged result in the agent projection |
| `get_status` | State of the case's artifacts and jobs |
| `get_overview` | The case overview |
| `query` | Queries: `threads`, `stacks`, `locks`, `classes`, `findings`, `links`, `dominators`, `objects`, `paths`, `native` (heap vs. native memory, same content as the view), `matreport` (sections of MAT reports; sensitive ones come with the title only) |
| `get_thread` | Detail of one thread |
| `focus` | Takes the user's panel to the evidence |
| `present_answer` | Shows an answer and a paused walk-through of highlights; enables guided visual navigation |
| `add_finding` | Records a finding; requires `claim`, `status`, `links`, `evidence`, `searchedNotFound`, `falsifier`, `limits` and `nextStep` |
| `request_discard` | Creates **only the preview** of a discard |
| `export_evidence` | Produces masked Markdown + JSON |
| `configure` | Title, description, profile and pool capacity |

The action parameter values (`triagem`, `aprofundar`, and finding statuses such as `observação`, `hipótese`, `confirmado`, `descartado`) are identifiers and stay the same in every language.

Through the actions, the agent only receives allowlisted metadata:
- **receives:** classes, counts, bytes, states, method frames and sanitized, masked thread names;
- **never receives:** String literals, system properties, ENVINFO, file paths or raw dump text. In OQL results only numbers, addresses (`0x…`) and class names of the heap (or of a package it has) pass; any other value arrives as `«texto omitido»`. In MAT reports, labels such as `java.lang.String @ 0x… <value>` lose the value.

**Revealing** unmasked values only works in the browser. The result is not saved and is recorded in the case log.

## Security and known limits

- **Server and credentials:** the HTTP server only listens on `127.0.0.1`, on an ephemeral port. The URL carries no credential: the start page sets an `HttpOnly; SameSite=Strict` cookie with the process token. Every `/api` call requires that cookie, every mutation requires a matching `Origin`, and unexpected `Host` headers are refused.
- **Destructive actions:** discard and reveal require a single-use nonce obtained by the page itself.
- **Threat model:** the protection is against web pages and other sites. A local process running as the same user can read the data on disk and talk to the server. This product does **not** promise that "nothing leaves the machine": what the agent receives goes to the model you use in Copilot.
- **Discard:** preview, then a confirmation click in the interface, then execution on the server. It only removes what the product created; originals referenced by path stay.
- **Disk writes:** atomic, with a format and version marker. A corrupted file produces an error and is never overwritten.

## Heap engine (Eclipse MAT via Docker)

By default, deep analysis uses a container: MAT 1.17 for HPROF and jdmpview for PHD. The container mounts the dump read-only and works in the case's private folder. Before starting, the preflight measures disk, Docker memory and RAM; if they are over budget, the job doesn't start and the interface shows the figures.

The image is built automatically on the first deep analysis, from `heap/docker/`. Base: `ibm-semeru-runtimes:open-21-jdk`. The build downloads MAT 1.17.0 from `download.eclipse.org` and checks its pinned sha256; only the build uses the network. The tag is `jda-mat:1.17-<hash of the context files>`, so editing a script produces a new image. When only the scripts change and an engine image with the same MAT is already here (label `jda.mat` with the sha256, or an earlier `jda-mat:1.17-*`), the new image is layered over it by copying the scripts only, in seconds and with no network: useful behind proxies that intercept TLS, where the MAT download fails (`curl` exit 60). Jobs run with `--network none`. The image only supports amd64.

Contents of `heap/docker/`:
- `run-mat.sh <hprof> <xmx> [rapido|completo]`: opens the HPROF once with the `jda.xml` Spec report (histogram, dominators, threads, suspects) and writes `report.zip` and `heap.threads`. It then runs an OQL query for the local objects of each frame, reusing the indexes, and writes `locals.csv`. In `completo` (full) mode it also produces `org.eclipse.mat.api:suspects`, `overview` and `top_components` in `/out/reports`. MAT's indexes live in `/out/work`, inside the case folder, and **are kept between analyses of the same file revision** (redo, mode change and OQL do not re-index).
- Indexes next to the dump: if the `.hprof` folder already has the indexes of an earlier MAT run (`<name>.index`, `<name>.a2s.index`, …, `<name>.threads`) newer than the dump, they are copied into `/out/work` and MAT skips indexing. The phase reads "reusing the existing indexes" and the result records `reusedIndexes` (`source` or `previous`).
- `run-oql.sh <hprof> <xmx> <job>`: runs one OQL query over the indexes in `/out/work` and writes `/out/oql/<job>/result.csv` (or `error.txt` with MAT's error lines). The 20 most recent queries per heap are kept.
- `run-phd.sh` + `phd.cmds`: `jdmpview` with `info class`, which produces `phd-info.txt`.
- Protocol with the extension: `JDA-PHASE`, `JDA-WARN` and `JDA-DONE` on stdout. Exit code 137 or `OutOfMemoryError` is treated as running out of memory.

If Docker isn't available, **Deep analysis** replies with the reason for HPROF, and for PHD without a local jdmpview. The state also appears in **Settings → Environment health**. Text triage works without Docker.

For PHD, you can also set the absolute path of a trusted, already installed `jdmpview` in **Settings → Heap engine**. With that path, PHD runs locally, outside the container, without network isolation or Docker resource limits; clear the field to go back to Docker. HPROF keeps using MAT in Docker. Results stay in the case's private folder.

## OQL queries

OQL (Object Query Language) is Eclipse MAT's query language: `SELECT columns FROM class alias WHERE condition`. In the canvas it runs in the same engine queue, over the indexes the deep analysis left, with no re-indexing; opening the indexes takes about 20 s and scanning millions of objects takes a few minutes. It needs an HPROF already deepened.

In **Memory → OQL query**, pick an example or write the query, click **Run query** and follow its state in **Queries of this case**. The same query reuses the stored result unless you tick re-run.

Example used in the validation on a JBoss with many `Timer-N` threads: what references each `java.util.Timer`?

```sql
SELECT classof(r).@name AS referenciador, toHex(r.@objectAddress) AS endereco
  FROM OBJECTS ( SELECT OBJECTS inbounds(t) FROM java.util.Timer t ) r
```

On the 1.7 GB heap it answered in 22 s with 217 rows: half of them `com.ibm.db2.jcc.t4.T4XAConnection`, that is, one timer per XA connection of the DB2 driver. To see the class loaders of those threads:

```sql
SELECT toHex(t.@objectAddress) AS endereco, t.@retainedHeapSize AS retido,
       t.contextClassLoader.@displayName AS classloader
  FROM java.util.TimerThread t
```

Rules of MAT's batch mode, checked by the canvas:
- `SELECT` only, one query at a time, up to 4000 characters;
- literals in **double** quotes (single quotes never match);
- `COUNT`, `SUM` and other aggregates produce no table: list the rows and read the total;
- `SELECT *` returns just the object list: project columns (`toHex(x.@objectAddress)`, `x.@retainedHeapSize`, `x.@length`, `classof(x).@name`, fields by name such as `m.size`);
- up to 5000 rows kept; cells masked and cut at 2000 characters.

Through the agent: `run_oql` `{caseId, query}` then `get_oql` `{caseId, jobId}`; in standalone, `POST /api/cases/<id>/oql` and `GET /api/cases/<id>/oql?job=<jobId>`. The skill's client sends `X-JDA-Agent: 1` and the server applies the agent projection (no text values).

## Standalone mode

Without Copilot, with Node.js 22+:

```powershell
./jda.ps1          # Windows
```
```sh
./jda.sh           # Linux / macOS
```

Open the printed URL. `JDA_PORT` fixes the port. The data is the same as the canvas's.

### In a container (no Node.js needed)

On a machine that only has Docker, run the canvas in a container and share the folders where your dumps are:

```powershell
./jda-docker.ps1 C:\dumps D:\incidents      # Windows
```
```sh
./jda-docker.sh ~/dumps /var/incidents       # Linux / macOS
```

With no folder, the repository's `examples` folder is shared. The folders are shared read-only, the cases live in the same data folder as the native mode, and the port is 47123 (`-Port` / `JDA_PORT` to change it). Deep analysis of heap dumps works too: the script gives the canvas access to the Docker of your computer (its socket), and the canvas starts Eclipse MAT in another container, just like the native mode. The first run builds a small canvas image (Node.js plus the Docker client, from `container/Dockerfile`); without internet it falls back to `node:22-alpine`, without deep analysis.

## Your files: native or container

The canvas can run on your computer (Copilot or `./jda.ps1`) or in a container (`./jda-docker.ps1`, or when the agent starts it that way). The interface is the same and always uses **the paths of your computer**:

- The chip at the top and **Settings → Where the canvas runs** say which mode is active. In a container they list the folders of your computer it can see, each with an **Allow this folder** button.
- **Allowed folders** are stored as paths of your computer, so the same settings work in both modes. A folder that is not available where the canvas runs is marked *not found* and does not block the others.
- When a path is wrong, the message says why: a missing file shows what the nearest folder contains; a folder that was not shared with the container says which folders are shared.

Whoever starts the canvas in a container declares the shared folders in `JDA_PATH_MAP` (`<path on your computer>=<path in the container>`, separated by `;`); `jda-docker.ps1` / `jda-docker.sh` do that for you. An agent that starts the canvas in a container should use these scripts, or pass the same variables (`JDA_PATH_MAP`, `JDA_RUNTIME=container`, `JDA_BIND_HOST=0.0.0.0`, `JDA_PUBLIC_HOST=127.0.0.1`, `JDA_PORT`; for deep analysis also the Docker socket and `JDA_DATA_HOST`, the path of the data folder on your computer).

The native and the container canvas can run at the same time on the same data folder: each one only takes the heap analyses it can run, and the paths attached from a folder are stored as paths of your computer, so a case works in both modes.

## Limitations

- **OpenJ9 system dump:** not validated; Docker Desktop's `core_pattern` prevented generating the fixture.
- **PHD:** class rankings only; it has no references, so there is no retained size and no links to threads.
- **Platform profiles:** inferred from thread names and validated only with synthetic dumps; confirm or change the profile in the case.
- **Pending human validation:** blind test (V7), real platform dumps (V10) and solved cases (V12). Script in `test/blind-test.md` (in Portuguese).

## Tests

```sh
docker run --rm -v "<extension-dir>:/w:ro" -w /w node:22-alpine sh -c 'node --test test/*.test.mjs'
```
