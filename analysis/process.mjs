// Triage (immediate, text formats): parse one artifact into the normalized result stored by the app.
import fsp from 'node:fs/promises';
import { parseHotspot } from './threaddump-hotspot.mjs';
import { parseJavacore } from './javacore.mjs';
import { parseHistogram } from './histogram.mjs';
import { parseJsonThreadDump } from './threaddump-json.mjs';
import { parseGcLog, parseNmt } from './gclog-nmt.mjs';
import { ADAPTERS } from './detect.mjs';
import { parseMatReportZip } from '../heap/mat-report.mjs';
import path from 'node:path';
import { tr } from '../i18n/server.mjs';

export const TEXT_LIMIT = 512 * 1024 * 1024;
// Bump when a parser starts extracting something new: stored triage results of an older version are redone
// (when the original is still reachable) the next time the case is opened.
// 2: javacore -Xmx / cgroup figures, GC log recent floor / heap max / container limit.
// 4: MAT report sections carry text and table blocks.
// 7: GC log carries its format (unified / jdk8) and the new limits text.
export const TRIAGE_VERSION = 7; // 4..6: MAT report sections carry table blocks and page titles (heap/mat-report.mjs MAT_REPORT_VERSION).

export function parseText(type, text, { artifactId, label, time = null }) {
  switch (type) {
    case 'threaddump-hotspot': return { snapshots: parseHotspot(text, { artifactId, label }) };
    case 'javacore': return { snapshots: parseJavacore(text, { artifactId, label }) };
    case 'threaddump-json': return { snapshots: parseJsonThreadDump(text, { artifactId, label }) };
    case 'histogram': return { histogram: parseHistogram(text, { artifactId, label, time }) };
    case 'gclog': return { gc: parseGcLog(text, { artifactId, label }) };
    case 'nmt': return { nmt: parseNmt(text, { artifactId, label }) };
    default: return null;
  }
}

export function isTriageType(type) { return ADAPTERS[type] && ADAPTERS[type].level === 'triage'; }
export function isDeepType(type) { return type === 'hprof' || type === 'phd'; }

export const ZIP_LIMIT = 256 * 1024 * 1024;

export async function triageFile(file, artifact) {
  const st = await fsp.stat(file);
  if (artifact.type === 'mat-report') {
    if (st.size > ZIP_LIMIT) throw Object.assign(new Error(tr`relatório zip acima de ${ZIP_LIMIT / 1024 ** 2} MiB`), { code: 'too_large' });
    const rep = parseMatReportZip(await fsp.readFile(file), { fileName: artifact.fileName || path.basename(file) });
    return { matReport: { ...rep, artifactId: artifact.id, label: artifact.label } };
  }
  if (st.size > TEXT_LIMIT) throw Object.assign(new Error(tr`arquivo de texto acima de ${TEXT_LIMIT / 1024 ** 2} MiB`), { code: 'too_large' });
  const text = await fsp.readFile(file, 'utf8');
  const r = parseText(artifact.type, text, { artifactId: artifact.id, label: artifact.label, time: artifact.time || null });
  if (!r) throw Object.assign(new Error(tr`tipo ${artifact.type} não tem triagem em texto`), { code: 'unsupported' });
  if (r.snapshots && !r.snapshots.some((s) => s.threads.length)) throw Object.assign(new Error(tr('nenhuma thread reconhecida no arquivo')), { code: 'parse_error' });
  return r;
}
