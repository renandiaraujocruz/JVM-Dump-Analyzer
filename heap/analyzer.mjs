// Turns MAT / jdmpview outputs (in the case's private work dir) into the normalized heap result with typed links.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseTable, num } from './mat-csv.mjs';
import { parseThreadsFile, THREADS_FORMAT } from './mat-threads.mjs';
import { readZip } from './zip.mjs';
import { parseHistogram } from '../analysis/histogram.mjs';
import { normAddr, normClass } from '../analysis/model.mjs';
import { link } from '../analysis/links.mjs';
import { maskText } from '../app/mask.mjs';
import { tr } from '../i18n/server.mjs';

const pageOf = (pages, prefix) => [...pages.keys()].filter((k) => new RegExp(`(^|/)pages/${prefix}\\d*\\.(csv|txt)$`).test(k)).sort(byPageNo);
function byPageNo(a, b) { return (Number(/(\d+)\.\w+$/.exec(a)?.[1]) || 0) - (Number(/(\d+)\.\w+$/.exec(b)?.[1]) || 0); }

/** "java.lang.Thread @ 0xf0a118b8  reactor-http-nio-2" → parts. */
export function parseObjectLabel(label) {
  const m = /^(class )?(.+?) @ (0x[0-9a-fA-F]+)(?:\s{2}(.*))?$/.exec(label.trim());
  if (!m) return { cls: label.trim(), address: null, isClass: false, extra: null };
  return { cls: m[2], address: normAddr(m[3]), isClass: !!m[1], extra: m[4] ? m[4].trim() : null };
}

function stripTags(s) { return s.replace(/<\/?(ul|li|b|i|br|p|strong|em|q)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{2,}/g, '\n').trim(); }

export async function buildHprofResult(outDir) {
  const zipBuf = await fsp.readFile(path.join(outDir, 'report.zip'));
  const pages = readZip(zipBuf);
  const txt = (k) => pages.get(k).toString('utf8');
  const warnings = [];
  const [hp] = pageOf(pages, 'histogram');
  const [dp] = pageOf(pages, 'dominators');
  const [tp] = pageOf(pages, 'threads');
  if (!hp || !dp) throw Object.assign(new Error(tr('relatório do MAT sem histograma ou dominadores (falha silenciosa do MAT)')), { code: 'mat_output' });
  const histogram = parseTable(txt(hp), ['Class Name', 'Objects', 'Shallow Heap']).map((r) => ({
    cls: normClass(r['Class Name']), instances: num(r.Objects), shallow: num(r['Shallow Heap']), retained: num(r['Retained Heap']), retainedApprox: true,
  }));
  const usedBytes = histogram.reduce((s, r) => s + (r.shallow || 0), 0);
  const dominators = parseTable(txt(dp), ['Class Name', 'Retained Heap']).map((r) => {
    const o = parseObjectLabel(r['Class Name']);
    const isThread = !o.isClass && /^java\.lang\.(Virtual)?Thread$|Thread$/.test(o.cls) && o.extra;
    return {
      label: o.isClass ? `classe ${o.cls}` : `${o.cls}@${o.address || '?'}`, cls: o.cls, address: o.address, isClass: o.isClass,
      shallow: num(r['Shallow Heap']), retained: num(r['Retained Heap']), pct: Math.round((num(r.Percentage) || 0) * 100000) / 1000,
      threadName: isThread ? o.extra : null,
    };
  });
  const threadRows = tp ? parseTable(txt(tp), ['Object / Stack Frame', 'Name']).map((r) => {
    const o = parseObjectLabel(r['Object / Stack Frame']);
    return {
      address: o.address, cls: o.cls, name: r.Name || null, virtual: /VirtualThread/.test(o.cls),
      shallow: num(r['Shallow Heap']), retained: num(r['Retained Heap']), maxLocalsRetained: num(r["Max. Locals' Retained Heap"]),
      daemon: r['Is Daemon'] === 'true', state: r.State || null,
    };
  }) : [];
  if (!tp) warnings.push({ code: 'no_thread_overview', text: tr('O MAT não gerou a visão de threads; elos thread→objeto indisponíveis.') });

  let stacks = [];
  try { stacks = parseThreadsFile(await fsp.readFile(path.join(outDir, 'heap.threads'), 'utf8')); } catch { warnings.push({ code: 'no_threads_file', text: tr('Arquivo de stacks do MAT (.threads) ausente: frames e locais por thread indisponíveis.') }); }
  const locals = new Map();
  try {
    for (const r of parseTable(await fsp.readFile(path.join(outDir, 'locals.csv'), 'utf8'), ['addr', 'cls'])) {
      const dm = /\[id=(0x[0-9a-fA-F]+)\]/.exec(r.dom || '');
      locals.set(normAddr(r.addr), { cls: normClass(r.cls), shallow: num(r.shallow), retained: num(r.retained), dominator: dm ? normAddr(dm[1]) : null });
    }
  } catch { if (stacks.length) warnings.push({ code: 'no_locals', text: tr('Consulta de locais não concluiu: tamanhos e dominância dos objetos referenciados por frame indisponíveis.') }); }

  const byAddr = new Map(threadRows.map((t) => [t.address, t]));
  const refCount = new Map();
  for (const s of stacks) for (const a of new Set(s.locals.map((l) => l.address))) refCount.set(a, (refCount.get(a) || 0) + 1);
  const dominatedBy = (addr, threadAddr) => {
    let cur = addr;
    for (let i = 0; i < 16 && cur; i++) {
      const info = locals.get(cur);
      if (!info) return false;
      if (info.dominator === threadAddr) return true;
      cur = info.dominator;
    }
    return false;
  };
  const links = [];
  const threads = stacks.map((s) => {
    const row = byAddr.get(s.address) || {};
    const name = row.name || `(thread ${s.address})`;
    const ls = s.locals.map((l) => {
      const info = locals.get(l.address) || {};
      const objLabel = `${info.cls || 'objeto'}@${l.address}`;
      const frameText = s.frames[l.frame] || `frame #${l.frame}`;
      const dom = info.retained != null && dominatedBy(l.address, s.address);
      const lk = [link('referencesFromFrame', name, objLabel, 'demonstrado', { frame: frameText, frameIndex: l.frame, threadAddress: s.address, object: l.address })];
      if (dom) lk.push(link('dominates', name, objLabel, 'demonstrado', { threadAddress: s.address, object: l.address, retained: info.retained }));
      links.push(...lk);
      return { address: l.address, frame: l.frame, frameText, cls: info.cls || null, shallow: info.shallow ?? null, retained: info.retained ?? null, dominatedByThread: dom, sharedWith: (refCount.get(l.address) || 1) - 1 };
    });
    return { address: s.address, name, virtual: !!row.virtual, daemon: !!row.daemon, state: row.state || null, retained: row.retained ?? null, maxLocalsRetained: row.maxLocalsRetained ?? null, frames: s.frames, locals: ls };
  });
  for (const t of threadRows) if (!threads.some((x) => x.address === t.address)) threads.push({ ...t, frames: [], locals: [] });
  // Big dominators not reachable from any thread frame: say so explicitly instead of guessing.
  for (const d of dominators.slice(0, 20)) {
    if (d.threadName) { links.push(link('dominates', d.threadName, d.label, 'demonstrado', { object: d.address, retained: d.retained })); continue; }
    const fromFrames = links.filter((l) => l.object === d.address && l.type === 'referencesFromFrame');
    d.links = fromFrames.length
      ? fromFrames.map((l) => ({ type: l.type, label: l.label, from: l.from, frame: l.frame, state: l.state }))
      : [{ type: null, label: tr('sem elo com thread'), state: 'não atribuível', reason: d.isClass ? tr('mantido por campo estático da classe (raiz do GC), não por uma thread') : tr('nenhum frame de thread referencia este objeto diretamente') }];
  }
  const suspects = [];
  const txtPages = [...pages.keys()].filter((k) => /pages\/.+\.txt$/.test(k)).sort(byPageNo);
  let cur = null;
  for (const k of txtPages) {
    const base = k.split('/').pop();
    if (/^Description/.test(base)) { cur = { title: tr`Suspeito ${suspects.length + 1}`, description: maskText(stripTags(txt(k))).slice(0, 4000), path: null, accumulated: null }; suspects.push(cur); }
    else if (cur && /^Shortest_Paths/.test(base)) cur.path = maskText(txt(k)).slice(0, 8000);
    else if (cur && /^Accumulated_Objects/.test(base) && !cur.accumulated) cur.accumulated = maskText(txt(k)).slice(0, 8000);
  }
  return {
    engine: 'mat-1.17', format: 'hprof', threadsFormat: THREADS_FORMAT,
    summary: { usedBytes, objects: histogram.reduce((s, r) => s + (r.instances || 0), 0), classes: histogram.length, retainedAvailable: true, histogramTruncated: histogram.length >= 5000, dominatorsTruncated: dominators.length >= 500 },
    histogram, dominators, threads, links, suspects,
    capabilities: { heap: 'supported', retained: 'supported', heapThreads: stacks.length ? 'supported' : 'unavailable', locals: locals.size ? 'supported' : 'unavailable' },
    warnings,
    limits: [tr('Retido por classe no histograma é aproximado (MAT APPROXIMATE).'), tr('Locais por frame vêm das raízes de GC da thread; locais otimizados pelo JIT podem não aparecer.')],
  };
}

export async function buildPhdResult(outDir) {
  const text = await fsp.readFile(path.join(outDir, 'phd-info.txt'), 'utf8');
  const h = parseHistogram(text, { artifactId: 'phd', label: tr('PHD') });
  if (!h.rows.length) throw Object.assign(new Error(tr('jdmpview não produziu a tabela de classes')), { code: 'mat_output' });
  return {
    engine: 'jdmpview', format: 'phd',
    summary: { usedBytes: h.total.bytes, objects: h.total.instances, classes: h.rows.length, retainedAvailable: false },
    histogram: h.rows.map((r) => ({ cls: r.cls, instances: r.instances, shallow: r.bytes, retained: null })),
    dominators: [], threads: [], links: [], suspects: [],
    capabilities: { heap: 'partial', retained: 'unavailable', heapThreads: 'unavailable', locals: 'unavailable' },
    warnings: [{ code: 'phd_limits', text: tr('PHD não guarda valores de campos nem raízes de thread: não há retido, dominadores, caminho até a raiz nem elos com threads. Para isso, use um heap dump HPROF ou system dump.') }],
    limits: [tr('Somente bytes rasos por classe.')],
  };
}
