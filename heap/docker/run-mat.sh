# Usage: sh run-mat.sh <hprof (read-only)> <xmx>. Writes report.zip, heap.threads, locals.csv to /out.
set -u
IN="$1"; XMX="$2"; OUT=/out; W="$OUT/work"
L=$(ls /opt/mat/plugins/org.eclipse.equinox.launcher_*.jar | head -1)
rm -rf /tmp/matcfg && cp -r /opt/mat/configuration /tmp/matcfg
mkdir -p "$W" && rm -f "$W"/*.zip
# MAT detects the format by extension and writes its indexes next to the dump: link the original into the work dir.
ln -sf "$IN" "$W/heap.hprof"

mat() {
  java "-Xmx$XMX" -Duser.language=en -Duser.country=US -Djava.io.tmpdir=/tmp \
    --add-exports=java.base/jdk.internal.org.objectweb.asm=ALL-UNNAMED \
    -jar "$L" -consoleLog -nosplash -configuration /tmp/matcfg -data /tmp/matws \
    -application org.eclipse.mat.api.parse "$@" > /tmp/mat.log 2>&1
  rc=$?
  grep -h -m 3 -E 'OutOfMemoryError' /tmp/mat.log
  return $rc
}

echo "JDA-PHASE parse"
cd "$W" || exit 2
mat "$W/heap.hprof" /opt/jda/jda.xml; rc=$?
cp /tmp/mat.log "$OUT/mat.log" 2>/dev/null
if [ $rc -ne 0 ] || [ ! -s "$W/heap_jda.zip" ]; then
  grep -v -E '^\s+at ' /tmp/mat.log | tail -12
  echo "JDA-FAIL parse rc=$rc"; exit $((rc ? rc : 3))
fi
mv -f "$W/heap_jda.zip" "$OUT/report.zip"
if [ -s "$W/heap.threads" ]; then cp -f "$W/heap.threads" "$OUT/heap.threads"; else echo "JDA-WARN o MAT não gerou o arquivo .threads"; fi

echo "JDA-PHASE locals"
if [ -s "$OUT/heap.threads" ]; then
  ADDRS=$(grep -o 'objectId=0x[0-9a-fA-F]*' "$OUT/heap.threads" | cut -d= -f2 | sort -u)
  N=$(printf '%s\n' "$ADDRS" | grep -c .)
  if [ "$N" -gt 20000 ]; then echo "JDA-WARN $N objetos locais; consultados apenas os 20000 primeiros"; ADDRS=$(printf '%s\n' "$ADDRS" | head -20000); fi
  if [ "$N" -gt 0 ]; then
    LIST=$(printf '%s\n' "$ADDRS" | paste -sd, -)
    rm -rf "$W/heap_Query"
    mat "$W/heap.hprof" "-command=oql \"SELECT toHex(o.@objectAddress) AS addr, classof(o).@name AS cls, o.@usedHeapSize AS shallow, o.@retainedHeapSize AS retained, dominatorof(o) AS dom FROM OBJECTS $LIST o\"" -format=csv -unzip org.eclipse.mat.api:query
    Q=$(find "$W/heap_Query" -name 'Query*.csv' 2>/dev/null | head -1)
    if [ -n "$Q" ] && [ -s "$Q" ]; then cp -f "$Q" "$OUT/locals.csv"; else echo "JDA-WARN consulta de locais não produziu resultado"; fi
  fi
fi
echo "JDA-DONE"
