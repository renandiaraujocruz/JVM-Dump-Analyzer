// Class histograms: HotSpot (jmap -histo / jcmd GC.class_histogram), OpenJ9 (jcmd GC.class_histogram)
// and jdmpview "info class" (used for PHD). Bytes are shallow sizes; retained size needs a heap engine.
import { normClass } from './model.mjs';
import { tr } from '../i18n/server.mjs';

export function looksLikeHistogram(text) {
  return /^\s*num\s+#instances\s+#bytes\s+class name/m.test(text)
    || /^\s*num\s+object count\s+total size\s+class name/m.test(text)
    || /^\s*instances\s+total size on heap\s+class name/m.test(text);
}

export function parseHistogram(text, { artifactId = 'a', label = 'histograma', time = null } = {}) {
  const rows = [];
  let total = null;
  let source = 'hotspot';
  if (/object count\s+total size/.test(text)) source = 'openj9';
  if (/total size on heap/.test(text)) source = 'jdmpview';
  for (const line of text.split(/\r\n|\n|\r/)) {
    let m = /^\s*\d+:\s+(\d+)\s+(\d+)\s+(\S+)(?:\s+\((.+)\))?\s*$/.exec(line);
    if (m) { rows.push({ cls: normClass(m[3]), raw: m[3], module: m[4] || null, instances: Number(m[1]), bytes: Number(m[2]) }); continue; }
    m = /^\s*\d+\s+(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line);
    if (m && source === 'openj9') { rows.push({ cls: normClass(m[3]), raw: m[3], module: null, instances: Number(m[1]), bytes: Number(m[2]) }); continue; }
    m = /^\s*(?:\d+:)?\s*(\d+)\s+(\d+)\s+(\S.*?)\s*$/.exec(line);
    if (m && source === 'jdmpview') { rows.push({ cls: normClass(m[3]), raw: m[3], module: null, instances: Number(m[1]), bytes: Number(m[2]) }); continue; }
    m = /^Total\s+(\d+)\s+(\d+)/.exec(line);
    if (m) { total = { instances: Number(m[1]), bytes: Number(m[2]) }; continue; }
    m = /Total number of objects:\s*(\d+)/.exec(line);
    if (m) { total = { ...(total || {}), instances: Number(m[1]) }; continue; }
    m = /Total size of objects:\s*(\d+)/.exec(line);
    if (m) { total = { ...(total || {}), bytes: Number(m[1]) }; continue; }
  }
  // jdmpview lists classes once per class loader; merge by name.
  const merged = new Map();
  for (const r of rows) {
    const k = r.cls;
    const e = merged.get(k);
    if (e) { e.instances += r.instances; e.bytes += r.bytes; } else merged.set(k, { ...r });
  }
  const list = [...merged.values()].sort((a, b) => b.bytes - a.bytes);
  if (!total) total = { instances: list.reduce((s, r) => s + r.instances, 0), bytes: list.reduce((s, r) => s + r.bytes, 0) };
  return {
    id: `${artifactId}-h0`, artifactId, label, kind: 'histogram', source, time,
    rows: list, total,
    capabilities: { shallow: 'supported', retained: 'unavailable', instances: 'supported' },
    limits: [tr('Bytes rasos (shallow): não incluem o que o objeto mantém vivo. Retido exige o MAT (Aprofundar).')],
  };
}

/** Compares ordered histograms of the same JVM: deltas first→last and whether growth is monotonic. */
export function compareHistograms(hs) {
  if (hs.length < 2) return null;
  const first = hs[0];
  const last = hs[hs.length - 1];
  const maps = hs.map((h) => new Map(h.rows.map((r) => [r.cls, r])));
  const classes = new Set();
  for (const h of hs) for (const r of h.rows) classes.add(r.cls);
  const rows = [];
  for (const cls of classes) {
    const series = maps.map((m) => (m.get(cls) ? m.get(cls).bytes : 0));
    const inst = maps.map((m) => (m.get(cls) ? m.get(cls).instances : 0));
    const dBytes = series[series.length - 1] - series[0];
    const dInst = inst[inst.length - 1] - inst[0];
    let monotonic = true;
    for (let i = 1; i < series.length; i++) if (series[i] < series[i - 1]) monotonic = false;
    rows.push({ cls, bytesSeries: series, instancesSeries: inst, deltaBytes: dBytes, deltaInstances: dInst, monotonic: monotonic && dBytes > 0 });
  }
  rows.sort((a, b) => b.deltaBytes - a.deltaBytes);
  return {
    samples: hs.map((h) => ({ id: h.id, label: h.label, time: h.time, totalBytes: h.total.bytes, totalInstances: h.total.instances })),
    deltaTotalBytes: last.total.bytes - first.total.bytes,
    rows,
  };
}
