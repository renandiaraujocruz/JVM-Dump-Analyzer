# Usage: sh run-phd.sh <phd (read-only)>. Writes /out/phd-info.txt (jdmpview "info class").
set -u
IN="$1"; OUT=/out
mkdir -p /tmp/phd && ln -sf "$IN" /tmp/phd/heap.phd
echo "JDA-PHASE jdmpview"
jdmpview -core /tmp/phd/heap.phd -cmdfile /opt/jda/phd.cmds > "$OUT/phd-info.txt" 2> /tmp/jdmpview.err; rc=$?
if [ $rc -ne 0 ] || ! grep -q 'total size on heap' "$OUT/phd-info.txt"; then
  tail -12 /tmp/jdmpview.err; tail -5 "$OUT/phd-info.txt"
  echo "JDA-FAIL jdmpview rc=$rc"; exit $((rc ? rc : 3))
fi
echo "JDA-DONE"
