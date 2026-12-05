// Contract tests: finding contract, vocabulary, path policy, storage integrity, tooltip coverage (V11).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, tmpDir, makeApp, writeFix } from './helpers.mjs';
import { validateFinding } from '../analysis/findings.mjs';
import { FORBIDDEN_TERMS } from '../analysis/links.mjs';
import { checkArtifactPath } from '../app/paths.mjs';
import { writeDoc, readDoc } from '../app/store.mjs';

const good = () => ({
  claim: 'A thread http-1 aguarda o monitor 0xabc por três amostras seguidas.',
  status: 'hipótese',
  links: [{ type: 'tenta_adquirir', from: 'http-1', to: '0xabc', state: 'demonstrado' }],
  evidence: [{ kind: 'thread', ref: 'http-1' }],
  searchedNotFound: ['deadlock declarado'],
  falsifier: 'Uma amostra em que http-1 não espera o monitor.',
  limits: ['Três amostras em 10 s.'],
  nextStep: 'Coletar mais amostras.',
});

test('finding contract: complete passes; each missing field is named', () => {
  assert.equal(validateFinding(good()).status, 'hipótese');
  for (const k of ['claim', 'status', 'links', 'evidence', 'searchedNotFound', 'falsifier', 'limits', 'nextStep']) {
    const f = good();
    delete f[k];
    assert.throws(() => validateFinding(f), (e) => e.code === 'invalid_finding' && e.message.includes(k), k);
  }
});

test('finding contract: forbidden vocabulary and "confirmado" without a strong link are rejected', () => {
  for (const claim of ['A thread http-1 é a dona do objeto grande.', 'Este é o código responsável pelo vazamento.', 'O lock causou a lentidão do serviço.']) {
    assert.throws(() => validateFinding({ ...good(), claim }), /termo proibido/);
  }
  const weak = { ...good(), status: 'confirmado', links: [{ type: 'possiblySameThread', from: 'a', to: 'b', state: 'possível' }] };
  assert.throws(() => validateFinding(weak), /confirmado/);
  assert.throws(() => validateFinding({ ...good(), links: [{ type: 'causa', from: 'a', to: 'b', state: 'demonstrado' }] }), /links\[\]\.type/);
});

test('path policy: relative, outside roots, directories and missing roots are rejected', () => {
  const root = tmpDir();
  const other = tmpDir();
  const inFile = writeFix(root, 'd.txt', 'x');
  const outFile = writeFix(other, 'd.txt', 'x');
  assert.equal(checkArtifactPath(inFile, [root]).size, 1);
  for (const [p, roots] of [['d.txt', [root]], [outFile, [root]], [root, [root]], [inFile, []], [path.join(root, 'nao-existe'), [root]]]) {
    assert.throws(() => checkArtifactPath(p, roots), (e) => e.code === 'path_rejected', String(p));
  }
  try {
    const link = path.join(root, 'link.txt');
    fs.symlinkSync(outFile, link);
    assert.throws(() => checkArtifactPath(link, [root]), (e) => e.code === 'path_rejected', 'symlink para fora');
  } catch (e) { if (e.code !== 'EPERM') throw e; }
});

test('storage: corrupt or foreign documents error out and are never overwritten', async () => {
  const d = tmpDir();
  const f = path.join(d, 'case.json');
  fs.writeFileSync(f, '{ corrompido');
  await assert.rejects(readDoc(f, 'case'), (e) => /storage_/.test(e.code));
  assert.equal(fs.readFileSync(f, 'utf8'), '{ corrompido');
  await writeDoc(f.replace('case', 'other'), 'settings', { a: 1 });
  await assert.rejects(readDoc(f.replace('case', 'other'), 'case'), (e) => /storage_/.test(e.code));

  const { app, dataDir, done } = await makeApp();
  try {
    const c = await app.createCase({ title: 'caso corrompido' }, 'teste');
    const cf = path.join(dataDir, 'cases', c.id, 'case.json');
    fs.writeFileSync(cf, 'lixo');
    await assert.rejects(app.status(c.id), (e) => /storage_/.test(e.code));
    assert.equal(fs.readFileSync(cf, 'utf8'), 'lixo');
  } finally { done(); }
});

// String literals of product code (comments removed) must not use the forbidden vocabulary.
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
}

test('vocabulary: no forbidden term in UI, help or module strings', () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!['test', 'node_modules', 'specs'].includes(e.name)) walk(p); } else if (/\.(mjs|js|html|json)$/.test(e.name)) files.push(p); } };
  walk(ROOT);
  const hits = [];
  for (const f of files) {
    const src = /\.(mjs|js)$/.test(f) ? stripComments(fs.readFileSync(f, 'utf8')) : fs.readFileSync(f, 'utf8');
    const text = f.endsWith('links.mjs') ? src.replace(/FORBIDDEN_TERMS = \[.*\];/, '') : src;
    for (const re of FORBIDDEN_TERMS) { const m = re.exec(text); if (m) hits.push(`${path.relative(ROOT, f)}: "${m[0]}"`); }
  }
  assert.deepEqual(hits, []);
});

test('tooltips (V11): every help key used by the UI exists, and every entry is complete', () => {
  const help = JSON.parse(fs.readFileSync(path.join(ROOT, 'ui', 'help.pt-BR.json'), 'utf8'));
  const keys = new Set(Object.keys(help).filter((k) => !k.startsWith('_')));
  // Any quoted literal inside a help namespace ("step.x", "thr.cpu"...) used by the UI must be a key.
  const prefixes = [...new Set([...keys].map((k) => k.split('.')[0]))].map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`['"\`]((?:${prefixes.join('|')})\\.[\\w.-]*\\w)['"\`]`, 'g');
  const used = new Set();
  for (const f of ['ui/app.js', 'ui/assistant.js', 'ui/index.html', 'analysis/links.mjs']) for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(re)) used.add(m[1]);
  assert.ok(used.size > 50, `poucas chaves encontradas (${used.size}); o padrão de busca mudou?`);
  assert.deepEqual([...used].filter((k) => !keys.has(k)), []);
  for (const k of keys) {
    const h = help[k];
    assert.ok(h && typeof h.t === 'string' && typeof h.what === 'string' && h.what.length > 10, `${k}: t/what`);
    assert.ok(typeof h.read === 'string' || typeof h.notProve === 'string', `${k}: como ler / o que não prova`);
  }
});
