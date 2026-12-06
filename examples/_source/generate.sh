#!/usr/bin/env bash
# Regenerates the example artifacts with real JVMs. Run from the repository root:
#
#   docker run --rm -v "$PWD/examples:/out" -w /out eclipse-temurin:21-jdk bash _source/generate.sh hotspot
#   docker run --rm --memory=256m -v "$PWD/examples:/out" -w /out ibm-semeru-runtimes:open-21-jdk bash _source/generate.sh openj9
#
# The OpenJ9 run uses --memory=256m so that the javacores show a container memory limit.
# Each case starts com.exemple.demo.ScenarioMain, waits for the problem to settle and collects the artifacts with
# the JVM's own tools (jstack -l, jcmd, kill -3). Thread names imitate each application server.
set -euo pipefail
JVM="${1:?hotspot ou openj9}"
ONLY="${2:-}"
OUT=/out
CLASSES=/tmp/classes
mkdir -p "$CLASSES"
javac -nowarn -d "$CLASSES" $(find "$OUT/_source/src" -name '*.java') 2>&1 | grep -v '^Note:' || true

PID=
start() { # start <case-dir> <java options...> -- <scenario> [stack]
  local dir="$1"; shift
  local opts=()
  while [ "$1" != "--" ]; do opts+=("$1"); shift; done; shift
  rm -f /tmp/phase2
  mkdir -p "$OUT/$dir"
  java "${opts[@]}" -cp "$CLASSES" com.exemple.demo.ScenarioMain "$@" > /tmp/app.log 2>&1 &
  PID=$!
  sleep 4
}
stop() { kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; }
want() { [ -z "$ONLY" ] || [[ "$1" == *"$ONLY"* ]]; }

# Three thread dumps 5 s apart, the way the README recommends collecting them.
jstacks() { local dir="$1" flags="${2:--l}"; for i in 1 2 3; do jstack $flags "$PID" > "$OUT/$dir/jstack-$i.txt"; if [ $i -lt 3 ]; then sleep 5; fi; done; }
javacores() {
  local dir="$1"
  for i in 1 2 3; do
    kill -3 "$PID"; sleep 2
    mv "$(ls -t /tmp/jc/javacore.* | head -1)" "$OUT/$dir/javacore-$i.txt"
    if [ $i -lt 3 ]; then sleep 3; fi
  done
}
nmt() { jcmd "$PID" VM.native_memory summary | sed '1{/^[0-9]*:$/d}' > "$OUT/$1/$2"; }

if [ "$JVM" = hotspot ]; then
  H=(-Xms256m -Xmx256m)
  want "01-deadlock (Spring Boot)" && { start "01-deadlock (Spring Boot)" "${H[@]}" -- deadlock-sync spring; jstacks "01-deadlock (Spring Boot)"; stop; }
  want "01-deadlock (JBoss EAP)" && { start "01-deadlock (JBoss EAP)" "${H[@]}" -- deadlock-juc jboss; jstacks "01-deadlock (JBoss EAP)"; stop; }
  # The JVM always declares deadlocks it finds. A cycle is only "inferred" when that section is missing, e.g. a
  # dump copied from a console log whose end was lost: here the real dump is cut right before the deadlock report.
  want "02-inferred-wait-cycle" && {
    d="02-inferred-wait-cycle"; start "$d" "${H[@]}" -- deadlock-sync spring; jstacks "$d"; stop
    for i in 1 2 3; do f="$OUT/$d/jstack-$i.txt"; sed -i '/^Found one Java-level deadlock:/,$d' "$f"; done; }
  want "03-lock-contention (Spring Boot)" && { start "03-lock-contention (Spring Boot)" "${H[@]}" -- contention spring; jstacks "03-lock-contention (Spring Boot)"; stop; }
  want "03-lock-contention (JBoss EAP)" && { start "03-lock-contention (JBoss EAP)" "${H[@]}" -- contention jboss; jstacks "03-lock-contention (JBoss EAP)"; stop; }
  want "04-logging-serializing-requests" && { start "04-logging-serializing-requests" "${H[@]}" -- log-contention spring; jstacks "04-logging-serializing-requests"; stop; }
  # without -l on purpose: the dump does not list the owners of java.util.concurrent locks
  want "05-wait-without-known-holder" && { start "05-wait-without-known-holder" "${H[@]}" -- no-holder spring; jstacks "05-wait-without-known-holder" " "; stop; }
  want "06-class-initialization-wait (HotSpot)" && { start "06-class-initialization-wait (HotSpot)" "${H[@]}" -- class-init spring; jstacks "06-class-initialization-wait (HotSpot)"; stop; }
  want "07-repeated-stack" && { start "07-repeated-stack" "${H[@]}" -- stuck-poll spring; jstacks "07-repeated-stack"; stop; }
  want "08-high-cpu-thread" && { start "08-high-cpu-thread" "${H[@]}" -- hot-loop spring; jstacks "08-high-cpu-thread"; stop; }
  want "09-blocked-event-loop (Spring Boot WebFlux)" && { start "09-blocked-event-loop (Spring Boot WebFlux)" "${H[@]}" -- event-loop spring; jstacks "09-blocked-event-loop (Spring Boot WebFlux)"; stop; }
  want "09-blocked-event-loop (JBoss EAP)" && { start "09-blocked-event-loop (JBoss EAP)" "${H[@]}" -- event-loop jboss; jstacks "09-blocked-event-loop (JBoss EAP)"; stop; }
  want "10-busy-finalizer" && { start "10-busy-finalizer" "${H[@]}" -- finalizer spring; sleep 3; jstacks "10-busy-finalizer"; stop; }
  want "11-single-spring-scheduler-thread" && { start "11-single-spring-scheduler-thread" "${H[@]}" -- scheduling spring; jstacks "11-single-spring-scheduler-thread"; stop; }
  want "12-saturated-thread-pool (Spring Boot)" && { start "12-saturated-thread-pool (Spring Boot)" "${H[@]}" -- pool-saturated spring; jstacks "12-saturated-thread-pool (Spring Boot)"; stop; }
  want "12-saturated-thread-pool (JBoss EAP)" && { start "12-saturated-thread-pool (JBoss EAP)" "${H[@]}" -- pool-saturated jboss; jstacks "12-saturated-thread-pool (JBoss EAP)"; stop; }
  want "13-class-growing-between-histograms" && {
    d="13-class-growing-between-histograms"; start "$d" "${H[@]}" -- session-leak spring
    for i in 1 2 3; do jcmd "$PID" GC.class_histogram | sed '1{/^[0-9]*:$/d}' > "$OUT/$d/histo-$i.txt"; if [ $i -lt 3 ]; then sleep 8; fi; done; stop; }
  want "14-large-retainer" && {
    d="14-large-retainer"; start "$d" -Xmx48m -- heap-retainers spring; rm -f "$OUT/$d/heap.hprof"
    jcmd "$PID" GC.heap_dump "$OUT/$d/heap.hprof" > /dev/null; stop; }
  want "15-floor-after-full-gc-rising" && {
    d="15-floor-after-full-gc-rising"; mkdir -p "$OUT/$d"
    start "$d" -Xmx256m "-Xlog:gc:file=$OUT/$d/gc.log:time,uptime,level,tags" -- gc-floor spring; sleep 26; stop; }
  want "16-largest-native-memory-area" && {
    d="16-largest-native-memory-area"; start "$d" "${H[@]}" -XX:NativeMemoryTracking=summary -- direct-buffers spring
    touch /tmp/phase2; sleep 4; nmt "$d" nmt-summary.txt; stop; }
  want "17-native-memory-growing" && {
    d="17-native-memory-growing"; start "$d" "${H[@]}" -XX:NativeMemoryTracking=summary -- direct-buffers spring
    nmt "$d" nmt-1.txt; touch /tmp/phase2; sleep 4; nmt "$d" nmt-2.txt; stop; }
  want "18-heap-close-to-the-limit" && {
    d="18-heap-close-to-the-limit"; mkdir -p "$OUT/$d"
    start "$d" -Xmx64m -Dlive.mb=50 -XX:NativeMemoryTracking=summary "-Xlog:gc:file=$OUT/$d/gc.log:time,uptime,level,tags" -- gc-overhead spring
    sleep 10; nmt "$d" nmt-summary.txt; stop; }
  want "19-gc-overhead" && {
    d="19-gc-overhead"; mkdir -p "$OUT/$d"
    start "$d" -Xmx48m -Dlive.mb=36 "-Xlog:gc:file=$OUT/$d/gc.log:time,uptime,level,tags" -- gc-overhead spring; sleep 12; stop; }
  want "20-thread-leak" && {
    d="20-thread-leak"; start "$d" "${H[@]}" -XX:NativeMemoryTracking=summary -- thread-leak spring
    jstack -l "$PID" > "$OUT/$d/jstack-1.txt"; nmt "$d" nmt-1.txt; touch /tmp/phase2; sleep 5
    jstack -l "$PID" > "$OUT/$d/jstack-2.txt"; nmt "$d" nmt-2.txt; stop; }
  want "21-classloader-leak" && {
    d="21-classloader-leak"; start "$d" "${H[@]}" -XX:NativeMemoryTracking=summary -- classloader-leak spring
    nmt "$d" nmt-1.txt; touch /tmp/phase2; sleep 8; nmt "$d" nmt-2.txt; stop; }
else
  mkdir -p /tmp/jc
  J=(-Xms256m -Xmx256m -Xdump:java:none "-Xdump:java:events=user,file=/tmp/jc/javacore.%seq.txt")
  want "01-deadlock (WebSphere OpenJ9)" && { start "01-deadlock (WebSphere OpenJ9)" "${J[@]}" -- deadlock-sync websphere; javacores "01-deadlock (WebSphere OpenJ9)"; stop; }
  want "06-class-initialization-wait (WebSphere OpenJ9)" && { start "06-class-initialization-wait (WebSphere OpenJ9)" "${J[@]}" -- class-init websphere; javacores "06-class-initialization-wait (WebSphere OpenJ9)"; stop; }
  want "12-saturated-thread-pool (WebSphere OpenJ9)" && { start "12-saturated-thread-pool (WebSphere OpenJ9)" "${J[@]}" -- pool-saturated websphere; javacores "12-saturated-thread-pool (WebSphere OpenJ9)"; stop; }
  # -Xmx above the container limit (docker run --memory=256m): the javacore shows both
  want "22-heap-larger-than-container-limit (WebSphere OpenJ9)" && {
    d="22-heap-larger-than-container-limit (WebSphere OpenJ9)"
    start "$d" -Xmx512m -Xdump:java:none "-Xdump:java:events=user,file=/tmp/jc/javacore.%seq.txt" -- container-limit websphere
    kill -3 "$PID"; sleep 2; mv "$(ls -t /tmp/jc/javacore.* | head -1)" "$OUT/$d/javacore.txt"; stop; }
fi
echo "ok ($JVM)"
