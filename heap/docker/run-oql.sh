# Usage: sh run-oql.sh <hprof (read-only)> <xmx> <jobId>. Runs one OQL query over the indexes an earlier deep analysis
# left in /out/work (no re-parse) and writes /out/oql/<jobId>/result.csv. The query comes from query.txt in that folder.
set -u
IN="$1"; XMX="$2"; JOB="$3"; OUT=/out; W="$OUT/work"; Q="$OUT/oql/$JOB"
L=$(ls /opt/mat/plugins/org.eclipse.equinox.launcher_*.jar | head -1)
rm -rf /tmp/matcfg && cp -r /opt/mat/configuration /tmp/matcfg
[ -s "$Q/query.txt" ] || { echo "JDA-FAIL consulta ausente"; exit 2; }
[ -s "$W/heap.index" ] || { echo "JDA-FAIL sem índices do MAT: aprofunde o heap dump antes de consultar"; exit 4; }
ln -sf "$IN" "$W/heap.hprof"
# One line; MAT reads the query between double quotes, so backslashes and quotes inside it are escaped.
QUERY=$(tr '\r\n\t' '   ' < "$Q/query.txt" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')

echo "JDA-PHASE oql"
cd "$W" || exit 2
rm -rf "$W/heap_Query" "$W/heap_Query.zip"
java "-Xmx$XMX" -Duser.language=en -Duser.country=US -Djava.io.tmpdir=/tmp \
  --add-exports=java.base/jdk.internal.org.objectweb.asm=ALL-UNNAMED \
  -jar "$L" -consoleLog -nosplash -configuration /tmp/matcfg -data /tmp/matws \
  -application org.eclipse.mat.api.parse "$W/heap.hprof" "-command=oql \"$QUERY\"" -format=csv -unzip org.eclipse.mat.api:query \
  > "$Q/mat.log" 2>&1
rc=$?
R=$(find "$W/heap_Query" -name '*.csv' 2>/dev/null | head -1)
if [ -n "$R" ] && [ -s "$R" ]; then
  head -c 20000000 "$R" > "$Q/result.csv"
else
  # Errors of the query itself (syntax, unknown class) are in the log; the canvas shows these lines.
  grep -h -m 8 -E 'SEVERE|ERROR|Exception|Problem|Encountered|Was expecting|not found' "$Q/mat.log" | grep -v -E '^\s+at ' | cut -c1-400 > "$Q/error.txt"
  echo "JDA-WARN a consulta não produziu resultado (rc=$rc)"
fi
rm -rf "$W/heap_Query" "$W/heap_Query.zip"
grep -h -m 3 -E 'OutOfMemoryError' "$Q/mat.log"
echo "JDA-DONE"
