// JVM Dump Analyzer — SDK wiring only. Domain logic lives in app/ and analysis/; every agent response
// passes through app/projection.mjs (allowlist, masked).
import { CanvasError, createCanvas, joinSession } from '@github/copilot-sdk/extension';
import declaration from './extension.json' with { type: 'json' };
import { createApp } from './app/create-app.mjs';
import { startServer } from './app/http.mjs';
import * as P from './app/projection.mjs';
import { maskText, sanitizeName } from './app/mask.mjs';
import { tr } from './i18n/server.mjs';

let session = null;
const log = (m) => { try { session?.log(String(m)); } catch { /* host gone */ } };

let runtime = null;
function getRuntime() {
  if (!runtime) {
    runtime = (async () => {
      const app = createApp({ log, sendToAgent: (prompt) => {
        if (!session) throw new CanvasError('agent_unavailable', tr('A sessão do agente ainda não está pronta.'));
        return session.send({ prompt });
      } });
      const server = await startServer(app, { log });
      return { app, server };
    })();
    runtime.catch(() => { runtime = null; });
  }
  return runtime;
}

async function call(fn) {
  try {
    const { app, server } = await getRuntime();
    return await fn(app, server);
  } catch (e) {
    if (e instanceof CanvasError) throw e;
    if (e && e.code && typeof e.code === 'string') throw new CanvasError(e.code, String(e.message || e.code));
    log(`erro interno: ${e && e.stack ? e.stack : e}`);
    throw new CanvasError('internal', tr('falha interna do JVM Dump Analyzer; veja o log da extensão'));
  }
}

const need = (input, ...keys) => {
  for (const k of keys) if (input == null || input[k] == null || input[k] === '') throw new CanvasError('invalid_input', tr`${k} é obrigatório`);
  return input;
};

const pAnalyze = (r) => ({
  artifactId: r.artifactId, status: r.status, jobId: r.jobId || null, reused: r.reused || undefined,
  message: r.message ? maskText(r.message) : undefined,
  error: r.error ? { code: r.error.code, message: maskText(String(r.error.message || '')) } : null,
  preflight: r.preflight ? { ok: r.preflight.ok, xmx: r.preflight.xmx, checks: r.preflight.checks.map((c) => ({ id: c.id, label: c.label, need: c.need, have: c.have, ok: c.ok, advisory: c.advisory || undefined })) } : undefined,
});

const pStatus = (s) => ({
  caseId: s.caseId, title: maskText(s.title), rev: s.rev, sizeBytes: s.sizeBytes,
  artifacts: s.artifacts.map((a) => ({ ...P.pArtifact(a), deep: a.deep ? { state: a.deep.state, jobId: a.deep.jobId, progress: a.deep.progress ?? null, error: a.deep.error ? { code: a.deep.error.code, message: maskText(String(a.deep.error.message || '')) } : null } : null })),
  jobs: s.jobs.map((j) => ({ id: j.id, artifactId: j.artifactId, state: j.state, progress: j.progress ?? null, error: j.error ? { code: j.error.code, message: maskText(String(j.error.message || '')) } : null })),
  pendingDiscards: s.pendingDiscards.map((p) => ({ id: p.id, target: p.target.kind, artifactId: p.target.artifactId || null, fileCount: p.fileCount, totalBytes: p.totalBytes })),
});

const actionHandlers = {
  present_answer: ({ instanceId, input }) => call((app) => {
    if (!instanceId) throw new CanvasError('invalid_input', tr('present_answer precisa de um painel aberto'));
    return app.presentAnswer(instanceId, need(input, 'caseId', 'answer', 'steps'));
  }),
  create_case: ({ input }) => call(async (app) => {
    const d = await app.createCase(need(input, 'title'), 'agente');
    return { caseId: d.id, title: maskText(d.title), profile: d.profile, next: tr('Anexe artefatos com add_artifact (caminho em pasta permitida) ou peça ao usuário que arraste os arquivos no canvas.') };
  }),
  list_cases: () => call(async (app) => P.pCaseList(await app.listCases())),
  add_artifact: ({ input }) => call(async (app) => {
    need(input, 'caseId', 'path');
    const a = await app.addArtifactByPath(input.caseId, { path: input.path, label: input.label }, 'agente');
    return { ...P.pArtifact(a), duplicate: !!a.duplicate };
  }),
  analyze: ({ input }) => call(async (app) => (await app.analyze(need(input, 'caseId').caseId, { artifactIds: input.artifactIds, level: input.level || 'triagem', force: !!input.force, matMode: input.matMode || 'rapido' })).map(pAnalyze)),
  run_oql: ({ input }) => call((app) => { need(input, 'caseId', 'query'); return app.runOql(input.caseId, { query: input.query, artifactId: input.artifactId, force: !!input.force }, 'agente'); }),
  get_oql: ({ input }) => call((app) => app.getOql(need(input, 'caseId').caseId, { jobId: input.jobId, page: input.page, pageSize: input.pageSize, forAgent: true })),
  get_status: ({ input }) => call(async (app) => pStatus(await app.status(need(input, 'caseId').caseId))),
  get_overview: ({ input }) => call((app) => app.getOverview(need(input, 'caseId').caseId)),
  query: ({ input }) => call((app) => { need(input, 'caseId', 'kind'); const { caseId, ...rest } = input; return app.query(caseId, rest); }),
  get_thread: ({ input }) => call((app) => { need(input, 'caseId', 'threadId'); return app.getThread(input.caseId, input.threadId); }),
  focus: ({ instanceId, input }) => call(async (app) => {
    need(input, 'caseId');
    if (!instanceId) throw new CanvasError('invalid_input', tr('focus precisa de um painel aberto (instanceId)'));
    const r = await app.focus(instanceId, input);
    return { ...r, note: tr('O painel foi levado à evidência; o usuário vê a mesma vista, filtros e seleção.') };
  }),
  add_finding: ({ input }) => call((app) => { need(input, 'caseId'); const { caseId, ...f } = input; return app.addFinding(caseId, f, 'agente'); }),
  request_discard: ({ input }) => call(async (app) => P.pDiscard(await app.requestDiscard(need(input, 'caseId').caseId, { artifactId: input.artifactId || null }, 'agente'))),
  export_evidence: ({ input }) => call(async (app) => {
    const r = await app.exportEvidence(need(input, 'caseId').caseId, 'agente');
    return { findings: r.findings, files: [r.markdownPath, r.jsonPath].map((p) => p.split(/[\\/]/).pop()), location: tr('pasta exports do caso (dados privados da extensão)'), markdown: r.markdown };
  }),
  configure: ({ input }) => call(async (app) => {
    need(input, 'caseId');
    const patch = {};
    for (const k of ['title', 'description', 'profile', 'poolCapacity']) if (input[k] !== undefined) patch[k] = input[k];
    const d = await app.configureCase(input.caseId, patch, 'agente');
    return { caseId: d.id, title: maskText(d.title), profile: d.profile, poolCapacity: Object.fromEntries(Object.entries(d.poolCapacity || {}).map(([k, v]) => [sanitizeName(k), v])) };
  }),
};

for (const c of declaration.canvases) for (const a of c.actions || []) if (!actionHandlers[a.name]) throw new Error(tr`ação sem handler: ${a.name}`);

const VIEWS_OPEN = new Set(['overview', 'artifacts', 'threads', 'locks', 'memory', 'findings', 'matrix', 'flame', 'native', 'settings']);

session = await joinSession({
  canvases: declaration.canvases.map((canvas) => createCanvas({
    ...canvas,
    actions: canvas.actions.map((action) => ({ ...action, handler: actionHandlers[action.name] })),
    open: ({ instanceId, input }) => call(async (app, server) => {
      const inp = input || {};
      const patch = {};
      if (typeof inp.caseId === 'string' && inp.caseId) patch.caseId = inp.caseId;
      if (typeof inp.view === 'string' && VIEWS_OPEN.has(inp.view)) patch.focus = { view: inp.view, at: Date.now() };
      if (Object.keys(patch).length) await app.setInstance(instanceId, patch);
      return { url: server.urlFor(instanceId) };
    }),
    // The shared server outlives a single panel; instance state stays on disk so a reopen restores it.
    onClose: async () => {},
  })),
});
