import fsp from 'node:fs/promises';
import { looksLikeHotspot } from './threaddump-hotspot.mjs';
import { looksLikeJavacore } from './javacore.mjs';
import { looksLikeHistogram } from './histogram.mjs';
import { looksLikeJsonThreadDump } from './threaddump-json.mjs';
import { looksLikeGcLog, looksLikeNmt } from './gclog-nmt.mjs';
import { zipNamesFromHead, looksLikeMatReportNames } from '../heap/mat-report.mjs';
import { tr } from '../i18n/server.mjs';

// Adapter matrix: what each artifact type can provide. "partial" and "unavailable" always come with a reason.
export const ADAPTERS = {
  'threaddump-hotspot': { label: tr('Thread dump HotSpot (jstack / jcmd / kill -3)'), level: 'triage', status: 'supported' },
  'threaddump-json': { label: tr('Thread dump JSON (Thread.dump_to_file)'), level: 'triage', status: 'supported' },
  javacore: { label: tr('javacore OpenJ9 / IBM'), level: 'triage', status: 'supported' },
  histogram: { label: tr('Histograma de classes'), level: 'triage', status: 'supported' },
  gclog: { label: tr('GC log (unificado ou JDK 8)'), level: 'triage', status: 'supported' },
  nmt: { label: tr('Native Memory Tracking'), level: 'triage', status: 'supported' },
  'mat-report': { label: tr('Relatório do Eclipse MAT (zip)'), level: 'triage', status: 'partial', reason: tr('Relatório já gerado pelo MAT: o canvas mostra o texto das seções (mascarado), sem consultar os objetos; para consultar, anexe o .hprof e aprofunde.') },
  hprof: { label: tr('Heap dump HPROF (HotSpot)'), level: 'deep', status: 'supported' },
  phd: { label: tr('Portable Heap Dump (OpenJ9)'), level: 'deep', status: 'partial', reason: tr('PHD não tem valores de campos nem raízes de thread; só ranking por classe (instâncias e bytes rasos).') },
  jfr: { label: tr('Java Flight Recorder'), level: 'deep', status: 'partial', reason: tr('Lidos apenas eventos de amostra de alocação e de execução.') },
  systemdump: { label: tr('System dump / core (OpenJ9)'), level: 'deep', status: 'unavailable', reason: tr('Não validado neste produto (o spike não conseguiu gerar core no Docker Desktop); não analisado.') },
};

export async function detectFile(file) {
  const fh = await fsp.open(file, 'r');
  let buf;
  try {
    buf = Buffer.alloc(65536);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    buf = buf.subarray(0, bytesRead);
  } finally { await fh.close(); }
  return detectBuffer(buf);
}

export function detectBuffer(buf) {
  const head = buf.subarray(0, 32).toString('latin1');
  if (head.startsWith('JAVA PROFILE 1.0.')) return 'hprof';
  if (buf.length > 20 && buf.subarray(2, 20).toString('latin1') === 'portable heap dump') return 'phd';
  if (head.startsWith('FLR\0')) return 'jfr';
  if (head.startsWith('\x7fELF') || head.startsWith('MDMP')) return 'systemdump';
  if (buf[0] === 0x1f && buf[1] === 0x8b) return { unsupported: tr('arquivo gzip: descompacte antes de anexar') };
  if (head.startsWith('PK\x03\x04')) {
    // MAT writes its reports as zips (index.html, toc.html, pages/); any other zip still has to be extracted.
    if (looksLikeMatReportNames(zipNamesFromHead(buf))) return 'mat-report';
    return { unsupported: tr('arquivo zip: extraia antes de anexar (só relatórios do Eclipse MAT são lidos como zip)') };
  }
  const text = buf.toString('utf8');
  if (looksLikeJavacore(text)) return 'javacore';
  if (looksLikeJsonThreadDump(text)) return 'threaddump-json';
  if (looksLikeNmt(text)) return 'nmt';
  if (looksLikeHotspot(text)) return 'threaddump-hotspot';
  if (looksLikeHistogram(text)) return 'histogram';
  if (looksLikeGcLog(text)) return 'gclog';
  return { unsupported: tr('formato não reconhecido (esperado: thread dump, javacore, histograma, GC log, NMT, hprof, phd, jfr ou relatório zip do MAT)') };
}
