// Application core without the SDK: used by extension.mjs (agent actions), http.mjs (the canvas page) and tests.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { defaultDataDir, assertId, isId, newId, checkArtifactPath, checkRoot, safeJoin, listFolder } from './paths.mjs';
import { describeRuntime, toHost, toLocal, isForeignPath, runtime } from './runtime.mjs';
import { readDoc, writeDoc, withLock, dirSize, listFiles, partialHash, StoreError } from './store.mjs';
import { audit, readAudit } from './audit.mjs';
import { sanitizeName, maskText } from './mask.mjs';
import { createQueue } from './queue.mjs';
import * as P from './projection.mjs';
import { detectFile, ADAPTERS } from '../analysis/detect.mjs';
import { triageFile, isTriageType, isDeepType, TRIAGE_VERSION } from '../analysis/process.mjs';
import { buildModel, threadRow, buildMatrix, buildFlame } from '../analysis/case-model.mjs';
import { buildNativeView } from '../analysis/native-view.mjs';
import { validateFinding, FINDING_STATUS } from '../analysis/findings.mjs';
import { LINK_TYPES, LINK_STATES, link } from '../analysis/links.mjs';
import { threadKey } from '../analysis/model.mjs';
import { PROFILE_IDS, loadProfiles } from '../analysis/profiles.mjs';
import { fmtBytes } from '../analysis/rules.mjs';
import * as dockerEngine from '../heap/runner-docker.mjs';
import { runNativePhd } from '../heap/runner-jdmpview.mjs';
import { preflight } from '../heap/preflight.mjs';
import { buildHprofResult, buildPhdResult } from '../heap/analyzer.mjs';
import { parseMatReportZip, redactValueLabels, MAT_REPORT_VERSION } from '../heap/mat-report.mjs';
import { validateOql, oqlHints, parseOqlCsv, oqlCellForAgent, knownClassSet, OQL_EXAMPLES } from '../heap/oql.mjs';
import { createAssistance } from './assistance.mjs';
import { tr, reviveDeep, src, setDefaultLocale, SOURCE_LOCALE, LOCALES } from '../i18n/server.mjs';

export const MAT_MODES = ['rapido', 'completo'];
export class AppError extends Error { constructor(code, message) { super(message); this.code = code; } }
const fail = (code, msg) => { throw new AppError(code, msg); };

const DEFAULT_SETTINGS = { allowedRoots: [], masking: true, xmxGiB: null, maxUploadGiB: 20, jdmpviewPath: null, locale: null };
const VIEWS = ['overview', 'artifacts', 'threads', 'locks', 'memory', 'findings', 'matrix', 'flame', 'native', 'settings'];

export function createApp({ dataDir = defaultDataDir(), log = () => {}, engine = dockerEngine, nativePhd = runNativePhd, startQueue = true, sendToAgent } = {}) {
  const casesDir = path.join(dataDir, 'cases');
  const events = new EventEmitter();
  events.setMaxListeners(100);
  const cache = new Map();
  const emit = (e) => events.emit('change', e);

  const caseDir = (id) => safeJoin(casesDir, assertId(id, 'caseId'));
  const caseFile = (id) => path.join(caseDir(id), 'case.json');
  const assistance = createAssistance({ caseDir, readCase, sendToAgent, emit });
  getSettings().catch(() => {}); // aplica o idioma salvo já na partida (respostas ao agente)

  // ---------- settings (human-only through the UI) ----------
  async function getSettings() {
    const d = await readDoc(path.join(dataDir, 'settings.json'), 'settings', null);
    const st = { ...DEFAULT_SETTINGS, ...(d ? stripMeta(d) : {}) };
    // O idioma escolhido também vale para o que não vem de uma requisição do canvas (respostas ao agente, logs).
    setDefaultLocale(st.locale || SOURCE_LOCALE);
    return st;
  }
  async function updateSettings(patch) {
    return withLock(path.join(dataDir, '.settings.lock'), async () => {
      const cur = await getSettings();
      if (patch.allowedRoots !== undefined) {
        if (!Array.isArray(patch.allowedRoots) || patch.allowedRoots.length > 20) fail('invalid_input', tr('allowedRoots deve ser uma lista (até 20)'));
        // Only folders being added are validated. A folder that was already allowed and has since disappeared
        // (deleted, renamed, or not present where the server runs) must not block adding or removing others;
        // it stays listed so the user can see it and remove it.
        const prev = new Set(cur.allowedRoots);
        // Stored as the user knows them (path on their computer), so the same settings work whether the canvas runs
        // natively or in a container that shares the folder under another path.
        cur.allowedRoots = [...new Set(patch.allowedRoots.map((r) => (prev.has(r) ? r : toHost(checkRoot(r)))))];
      }
      if (patch.masking !== undefined) cur.masking = !!patch.masking;
      if (patch.xmxGiB !== undefined) {
        if (patch.xmxGiB !== null && !(Number.isInteger(patch.xmxGiB) && patch.xmxGiB >= 1 && patch.xmxGiB <= 64)) fail('invalid_input', tr('xmxGiB deve ser inteiro entre 1 e 64 (ou vazio para automático)'));
        cur.xmxGiB = patch.xmxGiB;
      }
      if (patch.maxUploadGiB !== undefined) {
        if (!(Number.isInteger(patch.maxUploadGiB) && patch.maxUploadGiB >= 1 && patch.maxUploadGiB <= 200)) fail('invalid_input', tr('maxUploadGiB entre 1 e 200'));
        cur.maxUploadGiB = patch.maxUploadGiB;
      }
      if (patch.jdmpviewPath !== undefined) {
        const p = patch.jdmpviewPath;
        if (p !== null && (typeof p !== 'string' || !path.isAbsolute(p))) fail('invalid_input', tr('jdmpview deve ser um caminho absoluto ou vazio'));
        if (p !== null) {
          try { if (!fs.statSync(p).isFile()) fail('invalid_input', tr('jdmpview deve ser um arquivo')); }
          catch (e) { if (e instanceof AppError) throw e; fail('invalid_input', tr`não foi possível acessar jdmpview: ${e.message}`); }
        }
        cur.jdmpviewPath = p;
      }
      if (patch.locale !== undefined) {
        if (patch.locale !== null && !LOCALES.includes(patch.locale)) fail("invalid_input", tr`locale deve ser um de: ${LOCALES.join(", ")} (ou vazio para seguir o VS Code)`);
        cur.locale = patch.locale;
      }
      await writeDoc(path.join(dataDir, 'settings.json'), 'settings', cur);
      emit({ type: 'settings' });
      return cur;
    });
  }

  // ---------- cases ----------
  async function readCase(id) {
    const d = await readDoc(caseFile(id), 'case', null);
    if (!d) fail('not_found', tr`caso ${id} não encontrado`);
    return d;
  }
  async function mutateCase(id, fn) {
    const dir = caseDir(id);
    return withLock(path.join(dir, '.lock'), async () => {
      const d = await readCase(id);
      const r = await fn(d);
      d.rev = (d.rev || 0) + 1;
      d.updatedAt = new Date().toISOString();
      await writeDoc(caseFile(id), 'case', stripMeta(d));
      emit({ type: 'case', caseId: id });
      return r === undefined ? d : r;
    });
  }

  async function createCase({ title, description = '', profile = null } = {}, by = 'agente') {
    if (typeof title !== 'string' || !title.trim() || title.length > 200) fail('invalid_input', tr('title obrigatório (até 200 caracteres)'));
    if (typeof description !== 'string' || description.length > 4000) fail('invalid_input', tr('description até 4000 caracteres'));
    if (profile !== null && !PROFILE_IDS.includes(profile)) fail('invalid_input', tr`profile deve ser um de: ${PROFILE_IDS.join(', ')}`);
    const id = newId('caso');
    const doc = { id, title: title.trim(), description, profile, poolCapacity: {}, artifacts: [], findings: [], ruleReviews: [], pendingDiscards: [], createdAt: new Date().toISOString(), createdBy: by, rev: 1 };
    await fsp.mkdir(caseDir(id), { recursive: true });
    await writeDoc(caseFile(id), 'case', doc);
    await audit(caseDir(id), 'create_case', { by });
    emit({ type: 'cases' });
    return doc;
  }

  async function listCases() {
    let names = [];
    try { names = await fsp.readdir(casesDir); } catch { return []; }
    const out = [];
    for (const n of names) {
      if (!isId(n)) continue;
      try {
        const d = await readDoc(path.join(casesDir, n, 'case.json'), 'case', null);
        if (!d) continue;
        out.push({ id: d.id, title: d.title, createdAt: d.createdAt, updatedAt: d.updatedAt || d.createdAt, artifacts: d.artifacts.length, findings: d.findings.length, sizeBytes: await dirSize(path.join(casesDir, n)), ageDays: Math.floor((Date.now() - Date.parse(d.createdAt)) / 86400000) });
      } catch (e) { out.push({ id: n, error: { code: e.code || 'storage_error', message: e.message } }); }
    }
    return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  async function configureCase(id, patch = {}, by = 'agente') {
    return mutateCase(id, (d) => {
      if (patch.title !== undefined) { if (typeof patch.title !== 'string' || !patch.title.trim() || patch.title.length > 200) fail('invalid_input', tr('title inválido')); d.title = patch.title.trim(); }
      if (patch.description !== undefined) { if (typeof patch.description !== 'string' || patch.description.length > 4000) fail('invalid_input', tr('description inválida')); d.description = patch.description; }
      if (patch.profile !== undefined) { if (patch.profile !== null && !PROFILE_IDS.includes(patch.profile)) fail('invalid_input', tr`profile deve ser um de: ${PROFILE_IDS.join(', ')} (ou null para sugestão automática)`); d.profile = patch.profile; }
      if (patch.poolCapacity !== undefined) {
        if (!patch.poolCapacity || typeof patch.poolCapacity !== 'object' || Object.keys(patch.poolCapacity).length > 50) fail('invalid_input', tr('poolCapacity deve ser um objeto {pool: capacidade}'));
        for (const [k, v] of Object.entries(patch.poolCapacity)) if (typeof k !== 'string' || k.length > 120 || !Number.isInteger(v) || v < 1 || v > 100000) fail('invalid_input', tr`capacidade inválida para ${k}`);
        d.poolCapacity = patch.poolCapacity;
      }
      if (patch.artifactOrder !== undefined) {
        if (!Array.isArray(patch.artifactOrder)) fail('invalid_input', tr('artifactOrder deve ser lista de IDs'));
        const pos = new Map(patch.artifactOrder.map((a, i) => [a, i]));
        d.artifacts.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
      }
      d.configuredBy = by;
      return d;
    });
  }

  // ---------- artifacts ----------
  // Paths are stored as the user's computer knows them (toHost), so a case works both natively and in a container.
  const artifactInput = (d, a) => (a.source === 'path' ? toLocal(a.path) : safeJoin(caseDir(d.id), 'uploads', a.id, a.fileName));
  function missingSourceMessage(a) {
    if (a.source === 'path' && isForeignPath(a.path)) {
      return runtime().container
        ? tr`o arquivo ${a.path} não está numa pasta compartilhada com o contêiner do canvas; reinicie o canvas compartilhando essa pasta ou use o modo nativo`
        : tr`o arquivo ${a.path} foi anexado com o canvas num contêiner e esse caminho só existe lá; reanexe o arquivo pelo caminho do seu computador`;
    }
    return tr('o arquivo original não está mais acessível');
  }

  async function registerArtifact(caseId, { file, source, label, by, fileName, size, mtimeMs }) {
    const det = await detectFile(file);
    if (typeof det !== 'string') fail('unsupported', det.unsupported);
    const hash = await partialHash(file);
    const a = await mutateCase(caseId, (d) => {
      const dup = d.artifacts.find((x) => x.hash === hash && x.size === size && (source !== 'path' || toLocal(x.path) === file));
      if (dup) return { ...dup, duplicate: true };
      const art = { id: newId('a'), label: sanitizeName(label || fileName || path.basename(file), 120), type: det, source, size, mtimeMs, hash, addedAt: new Date().toISOString(), addedBy: by, status: isTriageType(det) ? 'pending' : 'added', revision: 1, ...(source === 'path' ? { path: toHost(file) } : { fileName }) };
      d.artifacts.push(art);
      return art;
    });
    if (a.duplicate) return a;
    await audit(caseDir(caseId), 'attach', { by, artifactId: a.id, type: a.type, source, size });
    if (isTriageType(a.type)) await runTriage(caseId, a.id);
    return getArtifact(caseId, a.id);
  }

  async function addArtifactByPath(caseId, { path: p, label } = {}, by = 'agente') {
    await readCase(caseId);
    const settings = await getSettings();
    const { real, size, mtimeMs } = checkArtifactPath(p, settings.allowedRoots);
    return registerArtifact(caseId, { file: real, source: 'path', label, by, size, mtimeMs });
  }

  async function addArtifactUpload(caseId, { name, stream, length }, by = 'usuário') {
    await readCase(caseId);
    const settings = await getSettings();
    const max = settings.maxUploadGiB * 1024 ** 3;
    if (length != null && length > max) fail('too_large', tr`arquivo maior que o limite de ${settings.maxUploadGiB} GiB`);
    const fileName = (sanitizeName(String(name || 'arquivo'), 120).replace(/[^\w.@()+-]+/g, '_').replace(/^\.+/, '') || 'arquivo');
    const tmpId = newId('a');
    const dir = safeJoin(caseDir(caseId), 'uploads', tmpId);
    await fsp.mkdir(dir, { recursive: true });
    const dest = path.join(dir, fileName);
    let written = 0;
    try {
      await pipeline(stream, async function* (src) { for await (const c of src) { written += c.length; if (written > max) throw new AppError('too_large', tr('limite de upload excedido')); yield c; } }, fs.createWriteStream(dest, { flags: 'wx' }));
    } catch (e) { await fsp.rm(dir, { recursive: true, force: true }); throw e; }
    const st = await fsp.stat(dest);
    let det;
    try { det = await detectFile(dest); } catch (e) { await fsp.rm(dir, { recursive: true, force: true }); throw e; }
    if (typeof det !== 'string') { await fsp.rm(dir, { recursive: true, force: true }); fail('unsupported', det.unsupported); }
    const hash = await partialHash(dest);
    const a = await mutateCase(caseId, (d) => {
      const art = { id: tmpId, label: fileName, type: det, source: 'upload', fileName, size: st.size, mtimeMs: st.mtimeMs, hash, addedAt: new Date().toISOString(), addedBy: by, status: isTriageType(det) ? 'pending' : 'added', revision: 1 };
      d.artifacts.push(art);
      return art;
    });
    await audit(caseDir(caseId), 'attach', { by, artifactId: a.id, type: a.type, source: 'upload', size: st.size });
    if (isTriageType(a.type)) await runTriage(caseId, a.id);
    return getArtifact(caseId, a.id);
  }

  async function getArtifact(caseId, aid) {
    const d = await readCase(caseId);
    const a = d.artifacts.find((x) => x.id === aid);
    if (!a) fail('not_found', tr`artefato ${aid} não encontrado`);
    return a;
  }

  /** Revalidates identity of a referenced original; a changed file becomes a new revision. */
  async function checkIdentity(d, a) {
    const file = artifactInput(d, a);
    let st;
    try { st = await fsp.stat(file); } catch { fail('source_missing', missingSourceMessage(a)); }
    if (st.size === a.size && Math.abs(st.mtimeMs - a.mtimeMs) < 2) return { file, changed: false };
    const hash = await partialHash(file);
    return { file, changed: hash !== a.hash, size: st.size, mtimeMs: st.mtimeMs, hash };
  }

  async function runTriage(caseId, aid) {
    const d = await readCase(caseId);
    const a = d.artifacts.find((x) => x.id === aid);
    if (!a) fail('not_found', tr('artefato não encontrado'));
    let status = 'ready';
    let error = null;
    let idn = null;
    try {
      idn = await checkIdentity(d, a);
      const rev = idn.changed ? a.revision + 1 : a.revision;
      const r = await triageFile(idn.file, a);
      await writeDoc(path.join(caseDir(caseId), 'results', aid, 'triage.json'), 'result', { artifactId: aid, revision: rev, triageVersion: TRIAGE_VERSION, ...r });
    } catch (e) {
      status = 'error';
      error = { code: e.code || 'parse_error', message: String(e.message).slice(0, 500) };
      log(`triagem ${aid}: ${e.message}`);
    }
    await mutateCase(caseId, (doc) => {
      const x = doc.artifacts.find((y) => y.id === aid);
      if (!x) return;
      if (idn && idn.changed) Object.assign(x, { revision: x.revision + 1, size: idn.size, mtimeMs: idn.mtimeMs, hash: idn.hash });
      x.status = status; x.error = error; x.analyzedAt = new Date().toISOString();
    });
    return { artifactId: aid, status, error };
  }

  async function analyze(caseId, { artifactIds, level = 'triagem', force = false, matMode = 'rapido' } = {}) {
    if (!['triagem', 'aprofundar'].includes(level)) fail('invalid_input', tr('level deve ser "triagem" ou "aprofundar"'));
    if (!MAT_MODES.includes(matMode)) fail('invalid_input', tr('matMode deve ser "rapido" ou "completo"'));
    const d = await readCase(caseId);
    const ids = artifactIds && artifactIds.length ? artifactIds : d.artifacts.map((a) => a.id);
    const out = [];
    for (const id of ids) {
      const a = d.artifacts.find((x) => x.id === id);
      if (!a) { out.push({ artifactId: id, status: 'error', error: { code: 'not_found', message: tr('artefato não encontrado') } }); continue; }
      if (isTriageType(a.type)) out.push(await runTriage(caseId, id));
      else if (isDeepType(a.type)) {
        if (level !== 'aprofundar') { out.push({ artifactId: id, status: 'needs_deep', message: tr('heap dump: use level "aprofundar" (executa o MAT; pode levar minutos)') }); continue; }
        out.push(await enqueueDeep(caseId, a, force, matMode));
      } else out.push({ artifactId: id, status: 'unsupported', message: ADAPTERS[a.type]?.reason || tr('sem analisador') });
    }
    return out;
  }

  let dockerCache = null;
  async function dockerInfoCached() {
    if (dockerCache && Date.now() - dockerCache.at < 30000) return dockerCache.v;
    const v = await engine.dockerInfo();
    dockerCache = { at: Date.now(), v };
    return v;
  }

  async function deepPlan(caseId, a, native = false, matMode = 'rapido') {
    const d = await readCase(caseId);
    const docker = native ? null : await dockerInfoCached();
    const workDir = caseDir(caseId);
    const pf = await preflight({ dumpBytes: a.size, workDir, docker, settings: await getSettings(), native, matMode });
    return { d, docker, pf };
  }

  async function enqueueDeep(caseId, a, force, matMode = 'rapido') {
    const settings = await getSettings();
    const nativePath = a.type === 'phd' ? settings.jdmpviewPath : null;
    const { docker, pf } = await deepPlan(caseId, a, !!nativePath, a.type === 'hprof' ? matMode : 'rapido');
    if (!nativePath && !docker.available) return { artifactId: a.id, status: 'blocked', error: { code: 'engine_unavailable', message: docker.reason }, preflight: pf };
    if (!nativePath && !engine.contextReady()) return { artifactId: a.id, status: 'blocked', error: { code: 'engine_missing', message: tr('Motor de heap não instalado (faltam os arquivos de heap/docker).') }, preflight: pf };
    if (!pf.ok) return { artifactId: a.id, status: 'blocked', error: { code: 'preflight', message: tr('Fora do orçamento de disco/memória; veja os números do preflight.') }, preflight: pf };
    const params = nativePath ? { engine: 'jdmpview-native', executable: nativePath } : { engine: 'docker-mat-1.17', xmx: pf.xmx };
    // "rapido" keeps the params of earlier versions, so a deep analysis already done is still reused.
    if (a.type === 'hprof' && matMode === 'completo') params.matMode = 'completo';
    const { job, reused } = await queue.enqueue({ caseId, artifactId: a.id, revision: a.revision, kind: a.type, params, force });
    return { artifactId: a.id, status: job.state, jobId: job.id, reused, preflight: pf };
  }

  // MAT writes its indexes next to the dump (<name>.index, <name>.a2s.index, ..., <name>.threads). When the dump's
  // folder already has them (MAT run by hand, or by another tool) and they are newer than the dump, they are copied
  // into work/ as heap.* and MAT skips the parse (minutes on dumps of a few GiB). Returns where they came from.
  async function seedMatIndexes(file, workDir) {
    await fsp.mkdir(workDir, { recursive: true });
    if (fs.existsSync(path.join(workDir, 'heap.index'))) return 'previous';
    const dir = path.dirname(file);
    const prefix = path.basename(file).replace(/\.[^.]+$/, '') + '.';
    let st;
    try { st = await fsp.stat(path.join(dir, prefix + 'index')); } catch { return null; }
    const dump = await fsp.stat(file);
    if (st.mtimeMs < dump.mtimeMs) return null;
    let names;
    try { names = (await fsp.readdir(dir)).filter((n) => n.startsWith(prefix) && (/^[\w.]*index$/.test(n.slice(prefix.length)) || n.slice(prefix.length) === 'threads')); } catch { return null; }
    try {
      for (const n of names) {
        const dest = path.join(workDir, 'heap.' + n.slice(prefix.length));
        await fsp.copyFile(path.join(dir, n), dest);
        const s2 = await fsp.stat(path.join(dir, n));
        await fsp.utimes(dest, s2.atime, s2.mtime);
      }
    } catch (e) {
      log(`índices do MAT não copiados: ${e.message}`);
      for (const n of names) await fsp.rm(path.join(workDir, 'heap.' + n.slice(prefix.length)), { force: true });
      return null;
    }
    return names.length ? 'source' : null;
  }

  async function readMatReports(dir, warnings) {
    let names = [];
    try { names = (await fsp.readdir(dir)).filter((n) => n.endsWith('.zip')).sort(); } catch { return []; }
    const out = [];
    for (const n of names) {
      try { out.push(parseMatReportZip(await fsp.readFile(path.join(dir, n)), { fileName: n })); } catch (e) { warnings.push({ code: 'mat_report', text: tr`relatório ${n} ilegível: ${e.message}` }); }
    }
    return out;
  }

  // ---------- OQL ----------
  function oqlDir(caseId, job) { return safeJoin(caseDir(caseId), 'work', job.artifactId, `r${job.revision}`, 'oql', job.id); }
  function pickOqlArtifact(d, artifactId) {
    const hs = d.artifacts.filter((a) => a.type === 'hprof' && a.deepAt);
    const a = artifactId ? hs.find((x) => x.id === artifactId) : hs[hs.length - 1];
    if (!a) fail('invalid_input', artifactId ? tr('artefato não é um HPROF já aprofundado') : tr('nenhum HPROF aprofundado no caso: aprofunde o heap dump antes de consultar com OQL'));
    return a;
  }
  async function runOql(caseId, { artifactId, query, force = false } = {}, by = 'usuário') {
    const q = validateOql(query);
    const d = await readCase(caseId);
    const a = pickOqlArtifact(d, artifactId);
    const docker = await dockerInfoCached();
    if (!docker.available) fail('engine_unavailable', docker.reason);
    if (!fs.existsSync(path.join(caseDir(caseId), 'work', a.id, `r${a.revision}`, 'work', 'heap.index'))) fail('invalid_input', tr('os índices do MAT deste heap não estão mais na pasta de trabalho: aprofunde de novo'));
    const { pf } = await deepPlan(caseId, a, false);
    const { job, reused } = await queue.enqueue({ caseId, artifactId: a.id, revision: a.revision, kind: 'oql', params: { engine: 'docker-mat-1.17', xmx: pf.xmx, query: q }, force });
    if (!reused) await audit(caseDir(caseId), 'oql', { by, artifactId: a.id, jobId: job.id, chars: q.length });
    return { jobId: job.id, state: job.state, reused, artifactId: a.id, hints: oqlHints(q) };
  }
  async function executeOql(job, { signal, progress }) {
    const d = await readCase(job.caseId);
    const a = d.artifacts.find((x) => x.id === job.artifactId);
    if (!a) throw new AppError('not_found', 'artefato removido');
    const { file, changed } = await checkIdentity(d, a);
    if (changed) throw new AppError('source_changed', tr('o arquivo original mudou desde que foi anexado; reanexe'));
    const rev = path.join(caseDir(job.caseId), 'work', a.id, `r${job.revision}`);
    const dir = oqlDir(job.caseId, job);
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'query.txt'), job.params.query, 'utf8');
    const { pf } = await deepPlan(job.caseId, a, false);
    const onLine = (l) => { if (/^JDA-PHASE oql/.test(l)) progress({ phase: tr('MAT: executando a consulta OQL'), since: new Date().toISOString() }); };
    const t0 = Date.now();
    const r = await engine.runEngine({ jobId: job.id, kind: 'oql', inputPath: file, outDir: rev, xmx: job.params.xmx || pf.xmx, memLimitBytes: pf.memLimitBytes, signal, onLine, extraArgs: [job.id] });
    await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ durationMs: Date.now() - t0, warnings: r.warnings || [] }));
    // Keeps the 20 most recent queries of this heap.
    const all = (await fsp.readdir(path.dirname(dir), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    if (all.length > 20) {
      const st = await Promise.all(all.map(async (n) => [n, (await fsp.stat(path.join(path.dirname(dir), n))).mtimeMs]));
      for (const [n] of st.sort((x, y) => y[1] - x[1]).slice(20)) await fsp.rm(path.join(path.dirname(dir), n), { recursive: true, force: true });
    }
    return { durationMs: Date.now() - t0 };
  }
  /** Without jobId: the case's OQL queries. With jobId: that query's result (forAgent: projection without free text). */
  async function getOql(caseId, { jobId, page: pg = 1, pageSize = 100, forAgent = false } = {}) {
    const jobs = (await queue.list()).filter((j) => j.caseId === caseId && j.kind === 'oql');
    const row = (j) => ({ jobId: j.id, artifactId: j.artifactId, state: j.state, query: j.params.query, createdAt: j.createdAt, finishedAt: j.finishedAt || null, error: j.error || null, progress: j.progress });
    if (!jobId) return { examples: OQL_EXAMPLES, queries: jobs.map(row).reverse().slice(0, 50) };
    const j = jobs.find((x) => x.id === jobId);
    if (!j) fail('not_found', tr`consulta ${jobId} não encontrada`);
    const out = { ...row(j), hints: oqlHints(j.params.query) };
    if (j.state !== 'done') return out;
    const dir = oqlDir(caseId, j);
    let csv = null;
    try { csv = await fsp.readFile(path.join(dir, 'result.csv'), 'utf8'); } catch { /* no result */ }
    try { out.durationMs = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8')).durationMs; } catch { /* old */ }
    if (csv == null) {
      let err = '';
      try { err = await fsp.readFile(path.join(dir, 'error.txt'), 'utf8'); } catch { /* none */ }
      if (!fs.existsSync(dir)) return { ...out, columns: [], rows: [], total: 0, note: tr('resultado removido (só as 20 consultas mais recentes de cada heap são mantidas); execute de novo') };
      return { ...out, columns: [], rows: [], total: 0, note: tr('A consulta não produziu tabela.'), mat: forAgent ? undefined : maskText(err).split('\n').filter(Boolean).slice(0, 8) };
    }
    const t = parseOqlCsv(csv);
    let rows = t.rows;
    if (forAgent) {
      const { m } = await loadModel(caseId);
      const known = knownClassSet(m.heaps.flatMap((h) => [...(h.histogram || []).map((r) => r.cls), ...(h.dominators || []).map((x) => x.cls)]));
      rows = rows.map((r) => r.map((c) => oqlCellForAgent(c, known)));
    }
    const size = Math.min(Math.max(1, Number(pageSize) || 100), 500);
    const p = Math.max(1, Number(pg) || 1);
    return { ...out, columns: t.columns, total: t.total, truncated: t.truncated, page: p, pageSize: size, rows: rows.slice((p - 1) * size, p * size),
      ...(forAgent ? { note: tr('Projeção do agente: só números, endereços e nomes de classe que o heap lista; os demais valores ficam no canvas.') } : {}) };
  }

  async function executeJob(job, { signal, progress }) {
    if (job.kind === 'oql') return executeOql(job, { signal, progress });
    const d = await readCase(job.caseId);
    const a = d.artifacts.find((x) => x.id === job.artifactId);
    if (!a) throw new AppError('not_found', 'artefato removido');
    const { file, changed } = await checkIdentity(d, a);
    if (changed) throw new AppError('source_changed', tr('o arquivo original mudou desde que foi anexado; reanexe'));
    const outDir = safeJoin(caseDir(job.caseId), 'work', a.id, `r${job.revision}`);
    // The MAT indexes (work/) stay between jobs of the same revision: a later "completo" run or an OQL query skips the parse.
    await fsp.mkdir(outDir, { recursive: true });
    for (const e of await fsp.readdir(outDir)) if (e !== 'work' && e !== 'oql') await fsp.rm(path.join(outDir, e), { recursive: true, force: true });
    const reusedIndexes = a.type === 'hprof' ? await seedMatIndexes(file, path.join(outDir, 'work')) : null;
    const matMode = job.params.matMode === 'completo' ? 'completo' : 'rapido';
    const native = job.kind === 'phd' && job.params.engine === 'jdmpview-native';
    const { pf } = await deepPlan(job.caseId, a, native, job.params.matMode === 'completo' ? 'completo' : 'rapido');
    const phases = { parse: tr('MAT: indexando o heap e gerando relatórios'), 'parse-reuse': tr('MAT: reaproveitando os índices existentes e gerando relatórios'), reports: tr('MAT: gerando os relatórios padrão (Leak Suspects, System Overview, Top Components)'), locals: tr('MAT: medindo objetos referenciados por frames'), jdmpview: tr('jdmpview: lendo o PHD (ranking de classes)'), 'build-image': tr('preparando a imagem do motor (primeira vez: baixa o MAT)') };
    const t0 = Date.now();
    const onLine = (l) => { const m = /^JDA-PHASE (\S+)/.exec(l); if (m) progress({ phase: phases[m[1]] || m[1], since: new Date().toISOString() }); };
    const r = native
      ? await nativePhd({ executable: job.params.executable, inputPath: file, outDir, signal, onLine })
      : await engine.runEngine({ jobId: job.id, kind: a.type, inputPath: file, outDir, xmx: job.params.xmx || pf.xmx, memLimitBytes: pf.memLimitBytes, signal, onLine, extraArgs: a.type === 'hprof' ? [matMode] : [] });
    const heap = a.type === 'phd' ? await buildPhdResult(outDir) : await buildHprofResult(outDir);
    if (a.type === 'hprof') {
      heap.matMode = matMode;
      heap.reusedIndexes = reusedIndexes;
      heap.matReports = await readMatReports(path.join(outDir, 'reports'), heap.warnings);
    }
    heap.warnings.push(...(r.warnings || []).map((w) => ({ code: 'engine_warn', text: w })));
    heap.durationMs = Date.now() - t0;
    await writeDoc(path.join(caseDir(job.caseId), 'results', a.id, 'heap.json'), 'result', { artifactId: a.id, revision: job.revision, heap });
    await mutateCase(job.caseId, (doc) => { const x = doc.artifacts.find((y) => y.id === a.id); if (x) { x.status = 'ready'; x.deepAt = new Date().toISOString(); } });
    return { durationMs: heap.durationMs };
  }
  executeJob.cleanup = async (job) => { if (job.params.engine !== 'jdmpview-native') await engine.removeContainer?.(dockerEngine.containerName(job.id)); };

  // Several canvas processes can share the data folder (native and container at the same time). A process only
  // takes a job it can run: its engine is available here and the file's path makes sense on this system.
  async function canRunJob(job) {
    let d;
    try { d = await readCase(job.caseId); } catch { return true; }
    const a = d.artifacts.find((x) => x.id === job.artifactId);
    if (!a) return true;
    if (a.source === 'path' && isForeignPath(a.path)) return false;
    if (job.params?.engine === 'jdmpview-native') return !!job.params.executable && fs.existsSync(job.params.executable);
    return (await dockerInfoCached()).available && engine.contextReady();
  }
  const queue = createQueue({ dataDir, execute: executeJob, canRun: canRunJob, onChange: (job) => { emit({ type: 'job', caseId: job.caseId, jobId: job.id, state: job.state, progress: job.progress }); cache.delete(job.caseId); }, log });
  if (startQueue) queue.start();

  // ---------- model ----------
  // Redoes, once, the triage stored by an older parser version, if the original can still be read.
  async function refreshOldTriage(caseId, d) {
    let redone = false;
    for (const a of d.artifacts) {
      if (a.status !== 'ready' || !isTriageType(a.type)) continue;
      const file = path.join(caseDir(caseId), 'results', a.id, 'triage.json');
      let tri = null;
      try { tri = await readDoc(file, 'result', null); } catch { continue; }
      if (!tri || tri.triageVersion === TRIAGE_VERSION) continue;
      try { await fsp.access(artifactInput(d, a)); } catch { continue; } // keep the old result
      const r = await runTriage(caseId, a.id);
      log(`triagem refeita (versão ${TRIAGE_VERSION}) ${a.id}: ${r.status}`);
      redone = true;
    }
    return redone;
  }

  // Reports stored before sections had blocks (tables): parsed again from the zips the "completo" run left.
  async function refreshMatReports(caseId, a, doc) {
    try {
      const dir = safeJoin(caseDir(caseId), 'work', a.id, `r${doc.revision}`, 'reports');
      const warnings = [];
      const reps = await readMatReports(dir, warnings);
      if (!reps.length) return doc;
      const next = { ...doc, heap: { ...doc.heap, matReports: reps } };
      await writeDoc(path.join(caseDir(caseId), 'results', a.id, 'heap.json'), 'result', { artifactId: a.id, revision: doc.revision, heap: next.heap });
      return next;
    } catch (e) { log(`relatórios do MAT ${a.id}: ${e.message}`); return doc; }
  }

  async function loadModel(caseId) {
    let d = await readCase(caseId);
    const c = cache.get(caseId);
    if (c && c.rev === d.rev) return { d, m: c.model };
    if (await refreshOldTriage(caseId, d)) d = await readCase(caseId);
    const results = [];
    for (const a of d.artifacts) {
      const dir = path.join(caseDir(caseId), 'results', a.id);
      let tri = null;
      let heap = null;
      try { tri = await readDoc(path.join(dir, 'triage.json'), 'result', null); } catch (e) { results.push({ artifact: a, status: 'error', error: { code: e.code, message: e.message } }); continue; }
      try { heap = await readDoc(path.join(dir, 'heap.json'), 'result', null); } catch (e) { log(`heap ${a.id}: ${e.message}`); }
      // Textos gravados em pt-BR voltam a ser traduzíveis (avisos, limites, rótulos e motivos fixos).
      if (tri) reviveDeep(tri);
      if (heap) reviveDeep(heap);
      if (heap && heap.heap && (heap.heap.matReports || []).some((r) => r.v !== MAT_REPORT_VERSION)) heap = await refreshMatReports(caseId, a, heap);
      if (tri && a.status === 'ready') results.push({ artifact: a, status: 'ready', ...stripMeta(tri) });
      else if (heap) results.push({ artifact: a, status: 'ready', heap: heap.heap });
      else results.push({ artifact: a, status: a.status, error: a.error || null });
    }
    const model = buildModel({ caseDoc: d, results });
    cache.set(caseId, { rev: d.rev, model });
    return { d, m: model };
  }

  async function status(caseId) {
    const d = await readCase(caseId);
    const jobs = (await queue.list()).filter((j) => j.caseId === caseId);
    const artifacts = d.artifacts.map((a) => {
      const js = jobs.filter((j) => j.artifactId === a.id && j.kind !== 'oql');
      const last = js[js.length - 1];
      return { ...a, deep: last ? { state: last.state, jobId: last.id, matMode: last.params?.matMode || (a.type === 'hprof' ? 'rapido' : null), progress: last.progress, error: last.error || null, startedAt: last.startedAt || null, finishedAt: last.finishedAt || null } : null };
    });
    return { caseId, title: d.title, rev: d.rev, artifacts, jobs: jobs.map((j) => ({ id: j.id, artifactId: j.artifactId, state: j.state, progress: j.progress, error: j.error || null, createdAt: j.createdAt })), sizeBytes: await dirSize(caseDir(caseId)), pendingDiscards: d.pendingDiscards || [] };
  }

  // ---------- queries ----------
  function pickSnapshot(m, snapshotId) {
    if (snapshotId) { const s = m.samples.find((x) => x.id === snapshotId); if (!s) fail('not_found', tr`amostra ${snapshotId} não encontrada`); return s; }
    return m.samples.filter((s) => s.capabilities.monitors !== 'unavailable').slice(-1)[0] || m.samples[m.samples.length - 1] || null;
  }
  const page = (rows, { page: pg = 1, pageSize = 50 } = {}) => {
    const size = Math.min(Math.max(1, pageSize | 0 || 50), 500);
    const p = Math.max(1, pg | 0 || 1);
    return { total: rows.length, page: p, pageSize: size, rows: rows.slice((p - 1) * size, p * size) };
  };
  const cmp = (key, order) => (a, b) => {
    const x = a[key]; const y = b[key];
    const r = x == null && y == null ? 0 : x == null ? 1 : y == null ? -1 : typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR');
    return order === 'desc' ? -r : r;
  };

  function filterThreads(snap, locks, f = {}) {
    let rows = snap.threads.map((t) => ({ t, r: threadRow(t, locks) }));
    if (f.hideInternal !== false) rows = rows.filter((x) => !x.r.internal || f.showInternal);
    if (f.hideIdle) rows = rows.filter((x) => !x.r.idle);
    if (f.state) rows = rows.filter((x) => x.r.state === f.state || x.r.stateRaw === f.state);
    if (f.pool) rows = rows.filter((x) => x.r.pool === f.pool);
    if (f.role) rows = rows.filter((x) => x.r.role === f.role);
    if (f.locks === 'holds') rows = rows.filter((x) => x.r.holds > 0);
    if (f.locks === 'waits') rows = rows.filter((x) => x.r.waitsOn);
    if (f.q) {
      const q = String(f.q).toLowerCase().slice(0, 200);
      // Match the masked name the agent sees, so a search cannot confirm a masked value.
      rows = rows.filter((x) => sanitizeName(x.t.name).toLowerCase().includes(q) || x.r.pool.toLowerCase().includes(q) || x.t.frames.some((fr) => fr.text.toLowerCase().includes(q)));
    }
    return rows;
  }

  async function query(caseId, input = {}) {
    const { kind } = input;
    const { m } = await loadModel(caseId);
    const f = input.filter || {};
    const order = input.order === 'asc' ? 'asc' : 'desc';
    switch (kind) {
      case 'threads': {
        const snap = pickSnapshot(m, input.snapshotId);
        if (!snap) return { kind, total: 0, rows: [], note: tr('nenhuma amostra de threads no caso') };
        const sortKey = ['name', 'state', 'cpuMs', 'depth', 'pool', 'holds', 'role', 'allocBytesSinceGc'].includes(input.sort) ? input.sort : 'name';
        const rows = filterThreads(snap, m.locks.get(snap.id), f).map((x) => P.pThreadRow(x.r)).sort(cmp(sortKey, input.sort ? order : 'asc'));
        return { kind, snapshotId: snap.id, snapshotLabel: snap.label, ...page(rows, input) };
      }
      case 'stacks': {
        const snap = pickSnapshot(m, input.snapshotId);
        if (!snap) return { kind, total: 0, rows: [] };
        const groups = new Map();
        for (const { t } of filterThreads(snap, m.locks.get(snap.id), { hideIdle: true, ...f })) {
          const k = t.state + '|' + t.frames.slice(0, Math.min(Math.max(1, Number(input.depth) || 5), 20)).map((x) => x.text).join('|');
          if (!groups.has(k)) groups.set(k, { state: t.state, frames: t.frames.slice(0, 12).map((x) => sanitizeName(x.text, 400)), threads: [] });
          groups.get(k).threads.push({ id: t.id, name: sanitizeName(t.name) });
        }
        const rows = [...groups.values()].map((g) => ({ ...g, count: g.threads.length, threads: g.threads.slice(0, 50) })).sort((a, b) => b.count - a.count);
        return { kind, snapshotId: snap.id, ...page(rows, input) };
      }
      case 'locks': {
        const snap = pickSnapshot(m, input.snapshotId);
        if (!snap) return { kind, total: 0, rows: [] };
        const L = m.locks.get(snap.id);
        const nameOf = (id) => { const t = snap.threads.find((x) => x.id === id); return t ? { id, name: sanitizeName(t.name), state: t.state } : { id, name: '?' }; };
        let rows = L.monitors.map((x) => P.pMonitor(x, nameOf));
        if (f.status) rows = rows.filter((x) => x.status === f.status);
        if (f.kind) rows = rows.filter((x) => x.kind === f.kind);
        for (const key of ['cls', 'addr', 'holders', 'waiters', 'parked', 'inWait']) {
          if (!f[key]) continue;
          const q = String(f[key]).toLowerCase().slice(0, 200);
          rows = rows.filter((x) => (Array.isArray(x[key]) ? x[key].map((t) => t.name).join(' ') : String(x[key] || '')).toLowerCase().includes(q));
        }
        if (f.q) rows = rows.filter((x) => (x.cls || '').toLowerCase().includes(String(f.q).toLowerCase()) || (x.addr || '').includes(String(f.q).toLowerCase()));
        if (!f.includeFree) rows = rows.filter((x) => x.status !== 'livre');
        return { kind, snapshotId: snap.id, cycles: L.cycles.map((c) => ({ declared: c.declared, status: c.status, threads: c.threads.map(nameOf) })), ...page(rows, input) };
      }
      case 'classes': {
        const src = input.source || 'auto';
        let base = null;
        let note = null;
        const heap = m.heaps[m.heaps.length - 1];
        if ((src === 'auto' || src === 'heap') && heap) { base = heap.histogram.map((r) => ({ cls: r.cls, instances: r.instances, bytes: r.shallow, retained: r.retained })); note = `heap ${heap.label}`; }
        else if (m.histograms.length) { const h = m.histograms[m.histograms.length - 1]; base = h.rows; note = `histograma ${h.label}`; }
        if (!base) return { kind, total: 0, rows: [], note: tr('nenhum histograma ou heap dump analisado') };
        const cmpRows = m.histCompare[0] ? new Map(m.histCompare[0].rows.map((r) => [r.cls, r])) : null;
        let rows = base.map((r) => ({ ...r, ...(cmpRows && cmpRows.get(r.cls) ? { deltaBytes: cmpRows.get(r.cls).deltaBytes, deltaInstances: cmpRows.get(r.cls).deltaInstances, monotonic: cmpRows.get(r.cls).monotonic } : {}) }));
        if (f.q) rows = rows.filter((r) => r.cls.toLowerCase().includes(String(f.q).toLowerCase()));
        if (f.package) rows = rows.filter((r) => r.cls.startsWith(String(f.package)));
        if (f.growing) rows = rows.filter((r) => r.monotonic);
        const sortKey = ['bytes', 'instances', 'retained', 'deltaBytes', 'cls'].includes(input.sort) ? input.sort : 'bytes';
        rows.sort(cmp(sortKey, sortKey === 'cls' && !input.order ? 'asc' : order));
        const totalBytes = base.reduce((s, r) => s + (r.bytes || 0), 0);
        return { kind, source: note, totalBytes, compare: m.histCompare[0] ? { samples: m.histCompare[0].samples.map((s) => ({ id: s.id, label: sanitizeName(s.label), totalBytes: s.totalBytes })), deltaTotalBytes: m.histCompare[0].deltaTotalBytes } : null, ...page(rows.map(P.pClassRow), input) };
      }
      case 'findings': {
        let rows = m.findings;
        if (f.status) rows = rows.filter((x) => x.status === f.status);
        if (f.author) rows = rows.filter((x) => String(x.author).startsWith(f.author));
        if (!f.includeDiscarded) rows = rows.filter((x) => x.status !== 'descartado' || f.status === 'descartado');
        const rank = { confirmado: 0, 'observação': 1, 'hipótese': 2, descartado: 3 };
        rows = [...rows].sort((a, b) => rank[a.status] - rank[b.status]);
        return { kind, ...page(rows.map(P.pFinding), input) };
      }
      case 'dominators': {
        const heap = m.heaps[m.heaps.length - 1];
        if (!heap) return { kind, total: 0, rows: [], note: tr('nenhum heap dump analisado (use analyze com level "aprofundar")') };
        let rows = heap.dominators;
        if (f.q) { const q = String(f.q).toLowerCase().slice(0, 200); rows = rows.filter((d) => [d.label, d.cls, d.address, d.threadName].some((v) => String(v || '').toLowerCase().includes(q))); }
        return { kind, heap: heap.label, summary: heap.summary, ...page(rows.map(P.pDominator), input) };
      }
      case 'objects': {
        const heap = m.heaps[m.heaps.length - 1];
        if (!heap) return { kind, total: 0, rows: [], note: tr('nenhum heap dump analisado') };
        let threads = heap.threads.filter((t) => t.locals.length || t.retained);
        if (f.thread) threads = threads.filter((t) => t.name.toLowerCase().includes(String(f.thread).toLowerCase()));
        let rows = threads.flatMap((t) => t.locals.map((l) => ({ thread: sanitizeName(t.name), threadRetained: t.retained, frame: sanitizeName(l.frameText, 400), frameIndex: l.frame, cls: l.cls, address: l.address, shallow: l.shallow, retained: l.retained, link: l.dominatedByThread ? LINK_TYPES.dominates.label : LINK_TYPES.referencesFromFrame.label, sharedWith: l.sharedWith })));
        // Busca sobre os valores já saneados (os mesmos que o agente vê), para não confirmar um valor mascarado.
        if (f.q) { const q = String(f.q).toLowerCase().slice(0, 200); rows = rows.filter((r) => [r.thread, r.frame, r.cls, r.address].some((v) => String(v || '').toLowerCase().includes(q))); }
        rows.sort(cmp(input.sort === 'shallow' ? 'shallow' : 'retained', order));
        return { kind, ...page(rows, input) };
      }
      case 'links': {
        const all = [...m.heaps.flatMap((h) => h.links), ...[...m.locks.values()].flatMap((L) => L.edges.map((e) => ({ ...e, from: nameById(m, e.from) })))];
        let rows = all;
        if (f.type) rows = rows.filter((l) => l.type === f.type);
        if (f.q) rows = rows.filter((l) => `${l.from} ${l.to}`.toLowerCase().includes(String(f.q).toLowerCase()));
        return { kind, types: Object.fromEntries(Object.entries(LINK_TYPES).map(([k, v]) => [k, v.label])), states: LINK_STATES, ...page(rows.map(P.pLink), input) };
      }
      case 'paths': {
        const heap = m.heaps[m.heaps.length - 1];
        if (!heap) return { kind, total: 0, rows: [] };
        return { kind, rows: heap.suspects.map((s) => ({ title: s.title, hasPath: !!s.path })), note: tr('O texto dos caminhos fica só no canvas (pode conter nomes internos); aqui vão apenas os títulos.') };
      }
      case 'native': return { kind, ...buildNativeView(m, { name: sanitizeName, forAgent: true }) };
      case 'matreport': {
        // Agent projection: sections that may quote the command line, system properties or String contents
        // (sensitive) go with the title only; the others with their masked text.
        const reps = m.matReports || [];
        if (!reps.length) return { kind, total: 0, rows: [], note: tr('nenhum relatório do MAT no caso (anexe o zip do relatório ou aprofunde no modo completo)') };
        let rows = reps.flatMap((r) => r.sections.map((s, i) => ({ report: sanitizeName(r.label), reportKind: r.kind, section: i, title: s.title, status: s.status, page: s.page, sensitive: s.sensitive, text: s.sensitive ? null : redactValueLabels(s.text), truncated: s.truncated })));
        if (f.type) rows = rows.filter((x) => x.reportKind === f.type);
        if (f.q) { const q = String(f.q).toLowerCase().slice(0, 200); rows = rows.filter((x) => x.title.toLowerCase().includes(q) || (x.text || '').toLowerCase().includes(q)); }
        return { kind, reports: reps.map((r) => ({ label: sanitizeName(r.label), kind: r.kind, title: r.title, source: r.source, sections: r.sections.length, suspects: r.suspects.map((s) => s.title), truncated: r.truncated, ...(r.waste ? { waste: agentWaste(r.waste) } : {}) })), ...page(rows, input) };
      }
      default: fail('invalid_input', 'kind deve ser threads | stacks | locks | classes | findings | dominators | objects | links | paths | native | matreport');
    }
  }

  function nameById(m, id) {
    for (const s of m.samples) { const t = s.threads.find((x) => x.id === id); if (t) return t.name; }
    return id;
  }

  async function getThread(caseId, threadId) {
    if (typeof threadId !== 'string' || threadId.length > 200) fail('invalid_input', tr('threadId inválido'));
    const { m } = await loadModel(caseId);
    const snap = m.samples.find((s) => threadId.startsWith(s.id + ':'));
    const t = snap && snap.threads.find((x) => x.id === threadId);
    if (!t) fail('not_found', tr`thread ${threadId} não encontrada (use query kind "threads")`);
    const L = m.locks.get(snap.id);
    const links = L.edges.filter((e) => e.from === t.id).map((e) => ({ ...e, from: t.name }));
    const k = threadKey(t);
    const across = m.samples.map((s) => { const x = s.threads.find((y) => threadKey(y) === k); return { snapshotId: s.id, label: sanitizeName(s.label), present: !!x, state: x ? x.state : null, top: x && x.frames[0] ? sanitizeName(x.frames[0].text, 300) : null, cpuMs: x ? x.cpuMs : null, threadId: x ? x.id : null }; });
    for (const h of m.heaps) {
      const ht = h.threads.filter((x) => x.name === t.name);
      if (ht.length === 1) {
        links.push(link('possiblySameThread', t.name, `${h.label}: thread @${ht[0].address}`, 'possível', { reason: tr('mesmo nome no heap dump; dumps de instantes diferentes') }));
        for (const l of h.links.filter((x) => x.threadAddress === ht[0].address)) links.push({ ...l, state: l.state === 'demonstrado' ? 'possível' : l.state, reason: tr('elo do heap dump; ligação com esta amostra é por nome') });
      } else if (ht.length > 1) links.push(link('possiblySameThread', t.name, tr`${h.label}: ${ht.length} threads homônimas`, 'não atribuível', { reason: tr('nomes repetidos no heap dump; não é possível escolher') }));
    }
    return P.pThreadDetail(t, { row: threadRow(t, L), links, across });
  }

  async function getOverview(caseId) {
    const { d, m } = await loadModel(caseId);
    return {
      caseId, title: maskText(d.title), profile: { chosen: d.profile, effective: m.profile.effective, suggestions: m.profile.suggestions.map((s) => ({ id: s.id, label: s.label, score: s.score, reasons: s.reasons.map((r) => maskText(r)), validatedOn: s.validatedOn, tie: !!s.tie })) },
      ...P.pOverview(m.overview),
      samples: m.samples.map((s) => ({ id: s.id, label: sanitizeName(s.label), vm: s.vm, time: s.time, threads: s.threads.length, deadlocks: (s.deadlocks || []).length, capabilities: s.capabilities })),
      coverage: m.coverage.map((c) => ({ artifactId: c.artifactId, label: sanitizeName(c.label), type: c.type, typeLabel: c.typeLabel, adapterStatus: c.adapterStatus, status: c.status, capabilities: c.capabilities, warnings: c.warnings.map((w) => w.code), counts: c.counts })),
    };
  }

  // ---------- findings ----------
  async function addFinding(caseId, input, by = 'agente') {
    const { m } = await loadModel(caseId);
    const norm = validateFinding(input, { snapshotIds: new Set(m.samples.map((s) => s.id)) });
    const f = { id: newId('f'), author: by, createdAt: new Date().toISOString(), ...norm };
    await mutateCase(caseId, (d) => { d.findings.push(f); });
    return P.pFinding(f);
  }

  async function reviewFinding(caseId, findingId, { status, note = '' }, by = 'usuário') {
    if (!FINDING_STATUS.includes(status)) fail('invalid_input', tr`status deve ser um de: ${FINDING_STATUS.join(', ')}`);
    if (typeof note !== 'string' || note.length > 1000) fail('invalid_input', tr('nota até 1000 caracteres'));
    const { m } = await loadModel(caseId);
    const f = m.findings.find((x) => x.id === findingId);
    if (!f) fail('not_found', tr('achado não encontrado'));
    if (status === 'confirmado' && !(f.links || []).some((l) => l.state === 'demonstrado' || l.state === 'corroborado')) fail('invalid_finding', tr('"confirmado" exige ao menos um elo demonstrado ou corroborado'));
    await mutateCase(caseId, (d) => {
      const own = d.findings.find((x) => x.id === findingId);
      if (own) { own.status = status; own.review = { by, note, at: new Date().toISOString() }; return; }
      d.ruleReviews = (d.ruleReviews || []).filter((r) => r.id !== findingId);
      d.ruleReviews.push({ id: findingId, status, by, note, at: new Date().toISOString() });
    });
    return { id: findingId, status };
  }

  // ---------- instance state (selection / focus; outside case.json) ----------
  const instFile = (iid) => safeJoin(dataDir, 'instances', `${String(iid).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128)}.json`);
  async function getInstance(iid) {
    const d = await readDoc(instFile(iid), 'instance', null);
    return d ? stripMeta(d) : { instanceId: iid, caseId: null, focus: null, seq: 0 };
  }
  async function setInstance(iid, patch) {
    const cur = await getInstance(iid);
    if (patch.caseId !== undefined) {
      if (patch.caseId !== null) await readCase(patch.caseId);
      // A focus points at evidence of one case: another case drops it.
      if (patch.caseId !== cur.caseId && patch.focus === undefined) cur.focus = null;
      cur.caseId = patch.caseId;
    }
    // "at" tells the page a focus apart from the one it already showed (or the user cleared); null clears it.
    if (patch.focus !== undefined) cur.focus = patch.focus ? { ...patch.focus, at: patch.focus.at || Date.now() } : null;
    cur.seq = (cur.seq || 0) + 1;
    cur.updatedAt = new Date().toISOString();
    await writeDoc(instFile(iid), 'instance', cur);
    emit({ type: 'instance', instanceId: iid });
    return cur;
  }

  async function focus(iid, { caseId, findingId, view, filter, selection, snapshotId } = {}) {
    await readCase(caseId);
    let fc;
    if (findingId) {
      const { m } = await loadModel(caseId);
      const f = m.findings.find((x) => x.id === findingId);
      if (!f) fail('not_found', tr('achado não encontrado'));
      fc = { ...(f.focus || { view: 'findings' }), findingId };
    } else {
      if (view && !VIEWS.includes(view)) fail('invalid_input', tr`view deve ser uma de: ${VIEWS.join(', ')}`);
      fc = { view: view || 'overview', filter: typeof filter === 'string' ? filter.slice(0, 200) : undefined, selection: typeof selection === 'string' ? selection.slice(0, 300) : undefined, snapshotId: typeof snapshotId === 'string' ? snapshotId : undefined };
    }
    await setInstance(iid, { caseId, focus: { ...fc, at: Date.now() } });
    return { instanceId: iid, caseId, focus: fc };
  }

  // ---------- discard: preview (agent or user) → confirm click (UI nonce) → execute ----------
  async function inventory(caseId, artifactId) {
    const base = caseDir(caseId);
    if (!artifactId) return { root: base, files: await listFiles(base) };
    const files = [];
    for (const sub of ['uploads', 'results', 'work']) {
      const dir = safeJoin(base, sub, assertId(artifactId, 'artifactId'));
      for (const f of await listFiles(dir)) files.push({ rel: path.join(sub, artifactId, f.rel), size: f.size });
    }
    return { root: base, files };
  }

  async function requestDiscard(caseId, { artifactId = null } = {}, by = 'agente') {
    const d = await readCase(caseId);
    if (artifactId && !d.artifacts.some((a) => a.id === artifactId)) fail('not_found', tr('artefato não encontrado'));
    const inv = await inventory(caseId, artifactId);
    const jobs = (await queue.list()).filter((j) => j.caseId === caseId && (!artifactId || j.artifactId === artifactId) && ['queued', 'running'].includes(j.state)).map((j) => j.id);
    const preview = {
      id: newId('descarte'), target: artifactId ? { kind: 'artifact', artifactId, label: d.artifacts.find((a) => a.id === artifactId).label } : { kind: 'case', caseId, label: d.title },
      fileCount: inv.files.length, totalBytes: inv.files.reduce((s, f) => s + f.size, 0), sample: inv.files.slice(0, 40).map((f) => f.rel), jobsToCancel: jobs,
      originalsKept: d.artifacts.filter((a) => a.source === 'path' && (!artifactId || a.id === artifactId)).length,
      requestedBy: by, requestedAt: new Date().toISOString(),
    };
    await mutateCase(caseId, (doc) => { doc.pendingDiscards = [...(doc.pendingDiscards || []).filter((p) => !(p.target.kind === preview.target.kind && p.target.artifactId === preview.target.artifactId)), preview]; });
    await audit(caseDir(caseId), 'discard_preview', { by, target: preview.target.kind, artifactId, files: preview.fileCount, bytes: preview.totalBytes });
    return { ...preview, sample: preview.sample.map((x) => maskText(x)), next: tr('Prévia criada. A execução só acontece por clique de confirmação do usuário no canvas.') };
  }

  async function cancelDiscard(caseId, previewId) {
    await mutateCase(caseId, (d) => { d.pendingDiscards = (d.pendingDiscards || []).filter((p) => p.id !== previewId); });
  }

  /** Only reachable from the UI with a single-use nonce (http.mjs). */
  async function executeDiscard(caseId, previewId, by = 'usuário') {
    const d = await readCase(caseId);
    const p = (d.pendingDiscards || []).find((x) => x.id === previewId);
    if (!p) fail('not_found', tr('prévia de descarte não encontrada ou já executada'));
    if (p.target.kind === 'case') {
      await queue.cancelFor({ caseId });
      await queue.removeFor({ caseId });
      return withLock(path.join(caseDir(caseId), '.lock'), async () => {
        await readCase(caseId);
        await fsp.rm(caseDir(caseId), { recursive: true, force: true });
        await audit(path.join(dataDir, 'global'), 'discard_case', { by, caseId, files: p.fileCount, bytes: p.totalBytes });
        cache.delete(caseId);
        emit({ type: 'cases' });
        return { discarded: 'case', caseId, files: p.fileCount, bytes: p.totalBytes };
      });
    }
    const aid = p.target.artifactId;
    await queue.cancelFor({ caseId, artifactId: aid });
    for (const sub of ['uploads', 'results', 'work']) await fsp.rm(safeJoin(caseDir(caseId), sub, assertId(aid, 'artifactId')), { recursive: true, force: true });
    await queue.removeFor({ caseId, artifactId: aid });
    await mutateCase(caseId, (doc) => {
      const prefix = `${aid}-`;
      doc.artifacts = doc.artifacts.filter((a) => a.id !== aid);
      doc.pendingDiscards = (doc.pendingDiscards || []).filter((x) => x.id !== previewId);
      for (const f of doc.findings) if ((f.evidence || []).some((e) => e.snapshotId && e.snapshotId.startsWith(prefix))) f.stale = tr('parte da evidência foi descartada');
    });
    await audit(caseDir(caseId), 'discard_artifact', { by, artifactId: aid, files: p.fileCount, bytes: p.totalBytes });
    return { discarded: 'artifact', artifactId: aid, files: p.fileCount, bytes: p.totalBytes };
  }

  // ---------- evidence package (Markdown + masked JSON) ----------
  async function exportEvidence(caseId, by = 'agente') {
    const ov = await getOverview(caseId);
    const { d, m } = await loadModel(caseId);
    const findings = m.findings.filter((f) => f.status !== 'descartado').map(P.pFinding);
    const pkg = {
      format: 'jvm-dump-analyzer/evidence', version: 1, generatedAt: new Date().toISOString(),
      case: { id: d.id, title: maskText(d.title) }, overview: { know: ov.know, dontKnow: ov.dontKnow, cannot: ov.cannot, next: ov.next, counts: ov.counts },
      profile: ov.profile, artifacts: d.artifacts.map(P.pArtifact), samples: ov.samples, coverage: ov.coverage, findings,
    };
    const L = [];
    const item = (x) => (typeof x === 'string' || x instanceof String ? x : x.text);
    L.push(tr`# Pacote de evidências — ${maskText(d.title)}`, '', tr`Gerado em ${pkg.generatedAt} pelo JVM Dump Analyzer. Valores mascarados; nomes de thread saneados.`, '');
    L.push(tr('## O que sabemos'), ...ov.know.map((x) => `- ${item(x)}`), '', tr('## O que não sabemos'), ...(ov.dontKnow.length ? ov.dontKnow.map((x) => `- ${item(x)}`) : [tr('- (nada registrado)')]), '');
    L.push(tr('## O que estes artefatos não dizem'), ...(ov.cannot.length ? ov.cannot.map((x) => `- ${item(x)}`) : [tr('- (nada registrado)')]), '', tr('## Próximo passo'), ...ov.next.map((x) => `- ${item(x)}`), '');
    L.push(tr('## Artefatos'), tr('| ID | Tipo | Tamanho | Estado |'), '|---|---|---|---|', ...d.artifacts.map((a) => `| ${a.id} | ${ADAPTERS[a.type]?.label || a.type} | ${fmtBytes(a.size)} | ${a.status} |`), '');
    L.push(tr('## Achados'));
    for (const f of findings) {
      L.push('', `### [${tr(f.status)}] ${f.claim}`, tr`- Autor: ${f.author}`);
      if (f.links.length) L.push(tr`- Elos: ${f.links.map((l) => `${l.from} —${l.label}→ ${l.to} (${tr(l.state)})`).join('; ')}`);
      L.push(tr`- Evidências: ${f.evidence.map((e) => `${e.kind}:${e.ref}${e.note ? ` (${e.note})` : ''}`).join('; ')}`);
      if (f.searchedNotFound.length) L.push(tr`- Procurado e não encontrado: ${f.searchedNotFound.join('; ')}`);
      L.push(tr`- O que mostraria que está errado: ${f.falsifier}`, tr`- Limites: ${f.limits.join('; ')}`, tr`- Próximo passo: ${f.nextStep}`);
    }
    const md = L.join('\n') + '\n';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(caseDir(caseId), 'exports');
    await fsp.mkdir(dir, { recursive: true });
    const mdPath = path.join(dir, `evidencias-${stamp}.md`);
    const jsonPath = path.join(dir, `evidencias-${stamp}.json`);
    await fsp.writeFile(mdPath, md, 'utf8');
    await fsp.writeFile(jsonPath, JSON.stringify(pkg, null, 2), 'utf8');
    await audit(caseDir(caseId), 'export', { by, findings: findings.length });
    return { markdownPath: mdPath, jsonPath, markdown: md.length > 30000 ? md.slice(0, 30000) + '\n' + tr('…(truncado; leia o arquivo)') + '\n' : md, findings: findings.length };
  }

  // ---------- reveal (UI only, never persisted, never to the agent) ----------
  async function reveal(caseId, { threadId }) {
    const { m } = await loadModel(caseId);
    for (const s of m.samples) {
      const t = s.threads.find((x) => x.id === threadId);
      if (t) { await audit(caseDir(caseId), 'reveal', { by: 'usuário', kind: 'thread' }); return { name: t.name, frames: t.frames.map((f) => f.text) }; }
    }
    fail('not_found', tr('thread não encontrada'));
  }

  // ---------- data for the UI views (masked) ----------
  async function uiMatrix(caseId) {
    const { m } = await loadModel(caseId);
    const mx = buildMatrix(m.samples.filter((s) => s.capabilities.monitors !== 'unavailable'), Infinity, { frames: true });
    mx.columns = mx.columns.map((c) => ({ ...c, label: sanitizeName(c.label) }));
    mx.rows = mx.rows.map((r) => ({ ...r, name: sanitizeName(r.name), pool: sanitizeName(r.pool), frames: (r.frames || []).map((x) => sanitizeName(x, 300)), cells: r.cells.map((c) => (c ? { ...c, top: c.top ? sanitizeName(c.top, 300) : null, sig: undefined } : null)) }));
    return mx;
  }
  async function uiFlame(caseId, { snapshotId, mode = 'top-down', includeIdle = false } = {}) {
    const { m } = await loadModel(caseId);
    const snap = pickSnapshot(m, snapshotId);
    if (!snap) return null;
    const tree = buildFlame(snap.threads, { mode: mode === 'bottom-up' ? 'bottom-up' : 'top-down', includeIdle: !!includeIdle });
    const clean = (n) => ({ name: sanitizeName(n.name, 300), value: n.value, children: n.children.map(clean) });
    return { snapshotId: snap.id, mode, tree: clean(tree) };
  }
  async function uiLockGraph(caseId, snapshotId) {
    const { m } = await loadModel(caseId);
    const snap = pickSnapshot(m, snapshotId);
    if (!snap) return null;
    const L = m.locks.get(snap.id);
    const mons = L.monitors.filter((x) => x.status !== 'livre');
    const tids = new Set(mons.flatMap((x) => [...x.holders, ...x.waiters, ...x.parked, ...x.released]));
    const cyc = new Set(L.cycles.flatMap((c) => c.threads));
    return {
      snapshotId: snap.id,
      threads: snap.threads.filter((t) => tids.has(t.id)).map((t) => ({ id: t.id, name: sanitizeName(t.name), state: t.state, inCycle: cyc.has(t.id) })),
      monitors: mons.map((x) => ({ addr: x.addr, cls: x.cls, kind: x.kind, status: x.status, contended: x.contended })),
      edges: L.edges.filter((e) => tids.has(e.from) && mons.some((x) => x.addr === e.to)).map((e) => ({ type: e.type, label: e.label, from: e.from, to: e.to, state: e.state })),
      cycles: L.cycles.map((c) => ({ declared: c.declared, status: c.status, threads: c.threads })),
    };
  }
  async function uiNative(caseId) {
    const { m } = await loadModel(caseId);
    return buildNativeView(m, { name: sanitizeName });
  }
  // MAT reports (imported zips and the "completo" mode): the page gets every section, sensitive ones included (masked).
  // Top Components summary for the agent: a Duplicate Strings alert goes without its text (counts only, but it sits
  // next to String values in the report).
  function agentWaste(w) {
    return { components: w.components.map(({ page, ...c }) => c), idle: w.idle.map(({ page, ...x }) => x), idleTotal: w.idleTotal,
      findings: w.findings.map(({ page, ...f }) => ({ ...f, text: f.sensitive ? null : redactValueLabels(f.text) })) };
  }
  async function uiMatReports(caseId) {
    const { m } = await loadModel(caseId);
    return (m.matReports || []).map((r) => ({ artifactId: r.artifactId, label: sanitizeName(r.label), source: r.source, kind: r.kind, kindLabel: r.kindLabel, title: r.title, pages: r.pages, truncated: r.truncated, suspects: r.suspects, pageTitles: r.pageTitles || {}, waste: r.waste || null, sections: r.sections }));
  }
  async function uiHeap(caseId) {
    const { m } = await loadModel(caseId);
    const h = m.heaps[m.heaps.length - 1];
    if (!h) return null;
    return { label: sanitizeName(h.label), engine: h.engine, format: h.format, summary: h.summary, capabilities: h.capabilities, warnings: h.warnings, limits: h.limits, suspects: h.suspects, durationMs: h.durationMs, threads: h.threads.filter((t) => t.retained || t.locals.length).map((t) => ({ ...t, name: sanitizeName(t.name), frames: t.frames.map((f) => sanitizeName(f, 400)), locals: t.locals.map((l) => ({ ...l, frameText: sanitizeName(l.frameText, 400) })) })).sort((a, b) => (b.retained || 0) - (a.retained || 0)).slice(0, 300) };
  }

  // Settings as the UI shows them: each allowed folder also in the form the user knows (path on their computer),
  // whether it still exists, and where the canvas runs (native or container, and the folders it can see).
  function settingsView(st) {
    return { ...st, roots: st.allowedRoots.map((r) => ({ path: r, display: toHost(toLocal(r)), exists: fs.existsSync(toLocal(r)) })), runtime: describeRuntime() };
  }
  async function getSettingsView() { return settingsView(await getSettings()); }
  async function updateSettingsView(patch) { return settingsView(await updateSettings(patch)); }
  // UI only: the agent never browses. With caseId, files already attached by path to that case are marked.
  async function browse(dir, caseId) {
    const res = listFolder(dir || null, (await getSettings()).allowedRoots);
    if (caseId && res.entries) {
      const d = await readCase(caseId);
      const attached = new Set(d.artifacts.filter((a) => a.source === 'path').map((a) => toLocal(a.path)));
      for (const e of res.entries) if (attached.has(e.path)) e.inCase = true;
    }
    return res;
  }

  async function health() {
    const docker = await dockerInfoCached();
    return { docker, engineFiles: engine.contextReady(), dataDir, node: process.version, platform: process.platform, queueOwner: queue.owner, runningJob: queue.running()?.id || null };
  }

  return {
    dataDir, events, getSettings, updateSettings, getSettingsView, updateSettingsView, browse, createCase, listCases, readCase, configureCase,
    addArtifactByPath, addArtifactUpload, getArtifact, analyze, status, query, getThread, getOverview,
    addFinding, reviewFinding, getInstance, setInstance, focus, requestDiscard, cancelDiscard, executeDiscard,
    exportEvidence, reveal, uiMatrix, uiFlame, uiLockGraph, uiNative, uiHeap, uiMatReports, runOql, getOql, health, loadModel,
    getAssistance: assistance.read, askAgent: assistance.ask, presentAnswer: assistance.present,
    agentAvailable: typeof sendToAgent === 'function',
    readAudit: (caseId) => readAudit(caseDir(caseId)), cancelJob: (id) => queue.cancel(id), queue,
    profiles: () => Object.values(loadProfiles()).map((p) => ({ id: p.id, label: p.label, validatedOn: p.validatedOn })),
    close: () => queue.stop(),
  };
}

function stripMeta(d) { const { format, version, ...rest } = d; return rest; }
export { StoreError };
