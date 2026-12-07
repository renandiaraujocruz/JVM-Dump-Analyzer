// MAT reports (import and "completo" mode), MAT index reuse and OQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { FIX, offlineEngine, tmpDir, makeApp } from './helpers.mjs';
import { createApp } from '../app/create-app.mjs';
import { detectBuffer } from '../analysis/detect.mjs';
import { parseMatReportZip, htmlToText, redactValueLabels } from '../heap/mat-report.mjs';
import { validateOql, oqlHints, parseOqlCsv, oqlCellForAgent, knownClassSet, OQL_EXAMPLES } from '../heap/oql.mjs';

// Minimal zip writer (stored or deflated entries) for synthetic MAT reports.
function makeZip(entries, { deflate = false } = {}) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const locals = [];
  const centrals = [];
  let off = 0;
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(text);
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const nm = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc32(raw), 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc32(raw), 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, data);
    centrals.push(ch, nm);
    off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

const page = (body) => `<!DOCTYPE HTML><html><head><title>Leak Suspects</title></head><body><div id="header"><a href="#content">Skip to main content</a></div><div id="content">${body}</body></html>`;
export function suspectsZip() {
  return makeZip({
    'toc.html': '<html><body><a href="index.html#i2">Overview</a><a href="pages/System_Properties3.html#i3">System Properties</a></body></html>',
    'index.html': page(`<h1 id="i1">Leak Suspects</h1><h2 id="i8"><img src="img/error.gif" alt="Status: error.">Problem Suspect 1</h2>
      <div><p>One instance of <strong><q>com.example.Cache</q></strong> loaded by <q>app</q> occupies <strong>169.7 MB (18%)</strong> bytes.</p>
      <p>Contato: fulano@example.com</p></div>
      <h3>Shortest Paths To the Accumulation Point</h3><table class="result"><thead><tr><th>Class Name</th><th>Ref. Objects</th></tr></thead>
      <tbody><tr><td>com.example.Cache @ 0x6d4c37f28</td><td>1</td></tr></tbody></table>`),
    'pages/System_Properties3.html': page('<h1>System Properties</h1><table class="result"><tr><td>db.password</td><td>segredo123</td></tr><tr><td>user.name</td><td>jboss</td></tr></table>'),
    'styles.css': 'body{}',
  });
}

test('MAT report zip: tables become blocks (head, numeric columns, totals, multi-line cells, secrets) and pie slices text', () => {
  const r = parseMatReportZip(makeZip({
    'index.html': page(`<h1>System Overview</h1><h2>Heap Dump Overview</h2>
      <table class="result"><tr><td>JVM Version</td><td>OpenJDK<br>17.0.9</td></tr><tr><td>Used heap dump</td><td align="right">912 MB</td></tr></table>
      <h2>Biggest Objects</h2><p>Pie</p><map><area shape="poly" alt="Slice (a)  com.example.Cache @ 0x1  Retained Size: 169.7 MB"></map><img src="img/pie.png" alt="Pie chart with 2 slices">
      <table class="result"><thead><tr><th>Class Name</th><th>Retained Heap</th></tr></thead><tbody>
      <tr><td>com.example.Cache @ 0x1</td><td align="right">177,946,624</td></tr><tr class="totals"><td>Total: 1 entry</td><td align="right">177,946,624</td></tr></tbody></table>
      <h2>Command Line Arguments</h2><table class="result"><tr><td>-Ddb.password</td><td>segredo123</td></tr></table>`),
    'pages/x.html': page('<h1>Vazio</h1>'),
    'toc.html': '<ul><li><a href="pages/c.html#i1">Comp A (20%)</a><ul><li><a href="pages/c.html#i2">Duplicate Strings</a><ul><li><a href="pages/x.html#i3">Comment</a></li></ul></li></ul></li></ul>',
    'styles.css': '',
  }), { fileName: 'heap_System_Overview.zip' });
  assert.equal(r.kind, 'overview');
  const ov = r.sections.find((s) => s.title === 'Heap Dump Overview');
  assert.equal(ov.blocks.length, 1);
  const t = ov.blocks[0];
  assert.equal(t.t, 'table');
  assert.deepEqual(t.head, []);
  assert.deepEqual(t.rows[0].cells, ['JVM Version', 'OpenJDK\n17.0.9'], 'line breaks kept inside a cell');
  assert.deepEqual(t.num, [false, true]);
  assert.match(ov.text, /JVM Version \| OpenJDK 17\.0\.9/, 'flat text joins the cell lines');
  const big = r.sections.find((s) => s.title === 'Biggest Objects');
  assert.match(big.blocks[0].text, /com\.example\.Cache @ 0x1 Retained Size: 169\.7 MB/, 'pie slices become text');
  const tb = big.blocks.find((b) => b.t === 'table');
  assert.deepEqual(tb.head, ['Class Name', 'Retained Heap']);
  assert.equal(tb.rows[1].total, true);
  assert.equal(tb.rows[0].total, undefined);
  const args = r.sections.find((s) => s.title === 'Command Line Arguments');
  assert.equal(args.sensitive, true);
  assert.deepEqual(args.blocks[0].rows[0].cells, ['-Ddb.password', '«oculto»']);
  assert.doesNotMatch(JSON.stringify(r), /segredo123/);
  assert.deepEqual(r.sections.find((s) => s.title === 'Vazio').blocks, [], 'empty sections stay (the page hides them)');
  assert.equal(r.pageTitles['pages/x.html'], 'Comp A (20%) › Duplicate Strings', 'sub-page titled from the toc');
});

test('Top Components: waste summary per component; small alerts dropped; String values stay out', () => {
  const comment = (t) => `<h5>Comment</h5><div>${t}</div>`;
  const r = parseMatReportZip(makeZip({
    'index.html': page('<h1>Top Components</h1><h2><a href="pages/c.html">Comp A (20%)</a></h2>'),
    'toc.html': `<ul><li><a href="index.html">Top Components</a></li><li><a href="pages/c.html#i1">Comp A (20%)</a><ul>
      <li><a href="pages/c.html#i2">Collection Fill Ratios</a><ul><li><a href="pages/f.html#i3">Comment</a></li></ul></li>
      <li><a href="pages/c.html#i4">Duplicate Strings</a><ul><li><a href="pages/d.html#i5">Comment</a></li></ul></li>
      <li><a href="pages/c.html#i6">Map Collision Ratios</a><ul><li><a href="pages/m.html#i7">Comment</a></li></ul></li>
      <li><a href="pages/c.html#i8">Empty Collections</a><ul><li><a href="pages/e.html#i9">Comment</a></li></ul></li></ul></li></ul>`,
    'pages/c.html': page('<h2>Comp A (20%)</h2><p>Size: 10 MB Classes: 5 Objects: 1k Class Loader: 1</p>'),
    'pages/f.html': page(`${comment('Detected the following collections with fill ratios below 20%:<ul><li>5,000 instances of java.util.HashMap retain &gt;= 2,000,000 bytes.</li></ul>')}
      <h5>java.util.HashMap</h5><table class="result"><thead><tr><th>Fill Ratio</th><th># Objects</th><th>Shallow Heap</th><th>Wasted Heap</th><th>Retained Heap</th></tr></thead>
      <tbody><tr><td>&lt;= 0.20</td><td align="right">5,000</td><td align="right">240,000</td><td align="right">1,234,567</td><td align="right">&gt;= 2,000,000</td></tr>
      <tr class="totals"><td>Total: 1 entry</td><td align="right">5,000</td><td align="right">240,000</td><td align="right">1,234,567</td><td></td></tr></tbody></table>`),
    'pages/d.html': page(`${comment('Found 2 occurrences of char[] with at least 10 instances having identical content. Total size is 3,000,000 bytes.Top elements include:<ul><li>12 × <q>segredoX</q></li></ul>')}<h5>segredoX</h5><p>x</p>`),
    'pages/m.html': page(comment('Detected the following maps with collision ratios above 80%:<ul><li>2 instances of java.util.HashMap retain &gt;= 9,048 bytes.</li></ul>')),
    'pages/e.html': page(comment('No excessive usage of empty collections found.')),
    'styles.css': '',
  }), { fileName: 'heap_Top_Components.zip' });
  assert.equal(r.kind, 'top_components');
  const w = r.waste;
  assert.deepEqual(w.components.map(({ page: p, ...c }) => c), [{ name: 'Comp A', pct: 20, size: '10 MB', classes: '5', objects: '1k' }]);
  assert.deepEqual(w.findings.map((f) => [f.component, f.analysis, f.sensitive]), [['Comp A', 'Collection Fill Ratios', false], ['Comp A', 'Duplicate Strings', true]], 'alerts under 1 MB and "No ..." verdicts are left out');
  assert.match(w.findings[0].text, /fill ratios below 20%:\n5,000 instances of java\.util\.HashMap/);
  assert.match(w.findings[1].text, /Total size is 3,000,000 bytes\.$/);
  assert.deepEqual(w.idle.map((x) => [x.cls, x.objects, x.wastedBytes]), [['java.util.HashMap', 5000, 1234567]]);
  assert.doesNotMatch(JSON.stringify(w), /segredoX/);
  assert.ok(r.sections.filter((s) => s.page === 'pages/d.html').every((s) => s.sensitive), 'the Duplicate Strings page is sensitive: its headings are String values');
});

test('MAT report zip: detected by its entries; any other zip stays unsupported', () => {
  assert.equal(detectBuffer(suspectsZip()), 'mat-report');
  const other = detectBuffer(makeZip({ 'a.txt': 'x', 'b/c.txt': 'y' }));
  assert.equal(typeof other, 'object');
  assert.match(String(other.unsupported), /extraia/);
});

test('MAT report zip: sections, status, suspects, masking and sensitive sections', () => {
  for (const deflate of [false, true]) {
    const r = parseMatReportZip(makeZip(Object.fromEntries(readEntries(suspectsZip())), { deflate }), { fileName: 'heap_Leak_Suspects.zip' });
    assert.equal(r.kind, 'suspects');
    assert.equal(r.title, 'Leak Suspects');
    const s1 = r.sections.find((s) => s.title === 'Problem Suspect 1');
    assert.ok(s1, 'heading without the status icon text');
    assert.equal(s1.status, 'error');
    assert.match(s1.text, /com\.example\.Cache/);
    assert.match(s1.text, /«email»/);
    assert.doesNotMatch(s1.text, /fulano@/);
    assert.deepEqual(r.suspects.map((x) => x.title), ['Problem Suspect 1']);
    const sp = r.sections.find((s) => s.title === 'System Properties');
    assert.equal(sp.sensitive, true);
    assert.doesNotMatch(sp.text, /segredo123/, 'password values are masked');
    const paths = r.sections.find((s) => /Shortest Paths/.test(s.title));
    assert.match(paths.text, /com\.example\.Cache @ 0x6d4c37f28 \| 1/);
  }
  assert.throws(() => parseMatReportZip(makeZip({ 'a.txt': 'x' })), (e) => e.code === 'parse_error');
  assert.equal(redactValueLabels('x | java.lang.String @ 0x6c0  segredo | 24'), 'x | java.lang.String @ 0x6c0 | 24');
  assert.equal(redactValueLabels('char[] @ 0x1 abc'), 'char[] @ 0x1 ');
  assert.equal(htmlToText('<p>a&nbsp;&lt;b&gt;</p><script>x</script>'), 'a <b>');
});

function readEntries(buf) {
  // Round-trip helper: names and texts of a stored zip made by makeZip.
  const out = [];
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const cs = buf.readUInt32LE(p + 18); const nl = buf.readUInt16LE(p + 26);
    out.push([buf.subarray(p + 30, p + 30 + nl).toString(), buf.subarray(p + 30 + nl, p + 30 + nl + cs).toString()]);
    p += 30 + nl + cs;
  }
  return out;
}

test('imported MAT report: triage, overview, page view and agent projection without sensitive text', async () => {
  const root = tmpDir('jda-matrep-');
  const s = await makeApp({ roots: [root] });
  try {
    const zip = path.join(root, 'heap_Leak_Suspects.zip');
    fs.writeFileSync(zip, suspectsZip());
    const c = await s.app.createCase({ title: 'MAT' }, 'agente');
    const a = await s.app.addArtifactByPath(c.id, { path: zip }, 'agente');
    assert.equal(a.type, 'mat-report');
    const st = await s.app.status(c.id);
    assert.equal(st.artifacts[0].status, 'ready');
    const ov = await s.app.getOverview(c.id);
    assert.ok(JSON.stringify(ov).includes('Leak Suspects'));
    const ui = await s.app.uiMatReports(c.id);
    assert.equal(ui.length, 1);
    assert.equal(ui[0].source, 'import');
    assert.ok(ui[0].sections.find((x) => x.title === 'System Properties').text.length > 0, 'the page gets the masked text');
    const q = await s.app.query(c.id, { kind: 'matreport', pageSize: 100 });
    const sp = q.rows.find((x) => x.title === 'System Properties');
    assert.equal(sp.text, null, 'sensitive sections go to the agent with the title only');
    assert.ok(q.rows.find((x) => x.title === 'Problem Suspect 1').text.includes('com.example.Cache'));
    assert.equal((await s.app.query(c.id, { kind: 'matreport', filter: { q: 'shortest' } })).total, 1);
  } finally { s.done(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('OQL: validation, hints, CSV masking and agent projection', () => {
  assert.equal(validateOql('  select * from java.lang.Thread t ; '), 'select * from java.lang.Thread t');
  for (const bad of ['DELETE FROM x', '', 'SELECT 1; SELECT 2', 'x'.repeat(10), `SELECT ${'a'.repeat(4001)}`]) assert.throws(() => validateOql(bad), (e) => e.code === 'invalid_input', bad.slice(0, 20));
  assert.equal(oqlHints('SELECT COUNT(t) FROM java.util.Timer t').length, 1);
  assert.equal(oqlHints("SELECT * FROM java.lang.String s WHERE s.toString() = 'x'").length, 2);
  for (const ex of OQL_EXAMPLES) { assert.equal(validateOql(ex.query), ex.query); assert.deepEqual(oqlHints(ex.query), [], ex.id); }
  const t = parseOqlCsv('referenciador,endereco,valor\r\ncom.example.Pool,0x1a2b,"fulano@example.com"\r\njava.util.TimerThread @ 0x77,0x3c,12\r\n');
  assert.deepEqual(t.columns, ['referenciador', 'endereco', 'valor']);
  assert.equal(t.total, 2);
  assert.equal(t.rows[0][2], '«email»');
  const known = knownClassSet(['com.example.Pool', 'java.util.TimerThread']);
  assert.equal(oqlCellForAgent('com.example.Pool', known), 'com.example.Pool');
  assert.equal(oqlCellForAgent('java.util.TimerThread @ 0x77', known), 'java.util.TimerThread @ 0x77');
  assert.equal(oqlCellForAgent('0x1a2b', known), '0x1a2b');
  assert.equal(oqlCellForAgent('1,234', known), '1,234');
  assert.equal(oqlCellForAgent('admin', known), '«texto omitido»');
  assert.equal(oqlCellForAgent('br.gov.algo', known), '«texto omitido»', 'unknown package');
  assert.equal(oqlCellForAgent('com.example.Other$Inner', known), 'com.example.Other$Inner', 'class of a package the heap has');
  assert.equal(oqlCellForAgent('java.lang.Class', known), 'java.lang.Class');
  assert.equal(oqlCellForAgent('com.example fulano', known), '«texto omitido»');
  const trail = parseOqlCsv('a,b,\n1,2,\n');
  assert.deepEqual(trail.columns, ['a', 'b'], 'trailing empty column dropped');
  assert.deepEqual(trail.rows[0], ['1', '2']);
});

// Engine stub that behaves like run-mat.sh / run-oql.sh on the golden report.
function fakeEngine(calls) {
  return {
    dockerInfo: async () => ({ available: true, memTotal: 64 * 1024 ** 3 }),
    contextReady: () => true,
    removeContainer: async () => {},
    runEngine: async (args) => {
      const work = path.join(args.outDir, 'work');
      calls.push({ kind: args.kind, extraArgs: args.extraArgs, hadIndex: fs.existsSync(path.join(work, 'heap.index')), workFiles: fs.existsSync(work) ? fs.readdirSync(work).sort() : [] });
      if (args.kind === 'oql') {
        const dir = path.join(args.outDir, 'oql', args.extraArgs[0]);
        const q = fs.readFileSync(path.join(dir, 'query.txt'), 'utf8');
        if (/Nada/.test(q)) fs.writeFileSync(path.join(dir, 'error.txt'), 'Class Nada not found\n');
        else fs.writeFileSync(path.join(dir, 'result.csv'), 'endereco,classe,nome\n0x10,java.util.TimerThread,Timer-0\n0x20,java.util.TimerThread,Timer-1\n');
        return { warnings: [] };
      }
      fs.mkdirSync(work, { recursive: true });
      fs.writeFileSync(path.join(work, 'heap.index'), 'idx');
      fs.copyFileSync(path.join(FIX, 'heap-golden', 'report.zip'), path.join(args.outDir, 'report.zip'));
      fs.copyFileSync(path.join(FIX, 'heap-golden', 'heap.threads'), path.join(args.outDir, 'heap.threads'));
      if (args.extraArgs[0] === 'completo') {
        fs.mkdirSync(path.join(args.outDir, 'reports'), { recursive: true });
        fs.writeFileSync(path.join(args.outDir, 'reports', 'heap_Leak_Suspects.zip'), suspectsZip());
      }
      return { warnings: [] };
    },
  };
}

async function waitJob(app, caseId, pred) {
  for (let i = 0; i < 200; i++) {
    await app.queue.tick();
    const st = await app.status(caseId);
    if (pred(st)) return st;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('job não terminou');
}

test('deep HPROF: quick then full mode reuse indexes; full adds MAT reports; sibling MAT indexes are seeded', async () => {
  const root = tmpDir('jda-matmode-');
  const dataDir = tmpDir('jda-matmode-data-');
  const calls = [];
  const app = createApp({ dataDir, engine: fakeEngine(calls), startQueue: false });
  try {
    await app.updateSettings({ allowedRoots: [root] });
    const hprof = path.join(root, 'dump.hprof');
    fs.writeFileSync(hprof, 'JAVA PROFILE 1.0.2\0');
    // Indexes MAT left next to the dump (newer than it) plus an unrelated file.
    const later = new Date(Date.now() + 60000);
    for (const n of ['dump.index', 'dump.a2s.index', 'dump.o2ret.index', 'dump.threads', 'dump_Leak_Suspects.zip', 'other.index']) {
      fs.writeFileSync(path.join(root, n), n);
      fs.utimesSync(path.join(root, n), later, later);
    }
    const c = await app.createCase({ title: 'modos' }, 'agente');
    const a = await app.addArtifactByPath(c.id, { path: hprof }, 'agente');
    await assert.rejects(app.analyze(c.id, { artifactIds: [a.id], level: 'aprofundar', matMode: 'turbo' }), (e) => e.code === 'invalid_input');
    const r1 = await app.analyze(c.id, { artifactIds: [a.id], level: 'aprofundar' });
    assert.equal(r1[0].status, 'queued');
    let st = await waitJob(app, c.id, (s) => s.artifacts[0].deep?.state === 'done');
    assert.equal(st.artifacts[0].deep.matMode, 'rapido');
    assert.deepEqual(calls[0].extraArgs, ['rapido']);
    assert.equal(calls[0].hadIndex, true, 'sibling indexes copied before MAT runs');
    assert.deepEqual(calls[0].workFiles, ['heap.a2s.index', 'heap.index', 'heap.o2ret.index', 'heap.threads']);
    let m = (await app.loadModel(c.id)).m;
    assert.equal(m.heaps[0].reusedIndexes, 'source');
    assert.equal(m.heaps[0].matMode, 'rapido');
    assert.equal(m.matReports.length, 0);

    const r2 = await app.analyze(c.id, { artifactIds: [a.id], level: 'aprofundar', matMode: 'completo' });
    assert.equal(r2[0].reused, false, 'another mode is another job');
    st = await waitJob(app, c.id, (s) => s.artifacts[0].deep?.matMode === 'completo' && s.artifacts[0].deep.state === 'done');
    assert.deepEqual(calls[1].extraArgs, ['completo']);
    assert.equal(calls[1].hadIndex, true, 'indexes of the earlier run kept in work/');
    m = (await app.loadModel(c.id)).m;
    assert.equal(m.heaps[0].reusedIndexes, 'previous');
    assert.equal(m.matReports.length, 1);
    assert.equal(m.matReports[0].source, 'deep');
    assert.equal(m.matReports[0].kind, 'suspects');
    // Same mode again without force: the finished job is reused.
    assert.equal((await app.analyze(c.id, { artifactIds: [a.id], level: 'aprofundar', matMode: 'completo' }))[0].reused, true);

    // OQL over the kept indexes.
    await assert.rejects(app.runOql(c.id, { query: 'DROP x' }), (e) => e.code === 'invalid_input');
    const o = await app.runOql(c.id, { query: 'SELECT toHex(t.@objectAddress) AS endereco FROM java.util.TimerThread t' });
    assert.equal(o.state, 'queued');
    await waitJob(app, c.id, () => true);
    let res;
    for (let i = 0; i < 100; i++) { await app.queue.tick(); res = await app.getOql(c.id, { jobId: o.jobId }); if (res.state === 'done') break; await new Promise((r) => setTimeout(r, 20)); }
    assert.equal(res.state, 'done');
    assert.deepEqual(res.columns, ['endereco', 'classe', 'nome']);
    assert.equal(res.total, 2);
    assert.equal(res.rows[0][2], 'Timer-0', 'the page sees the (masked) value');
    const ag = await app.getOql(c.id, { jobId: o.jobId, forAgent: true });
    assert.equal(ag.rows[0][0], '0x10');
    assert.equal(ag.rows[0][2], '«texto omitido»', 'names never reach the agent');
    const call = calls.find((x) => x.kind === 'oql');
    assert.equal(call.hadIndex, true);
    // Status of the artifact ignores OQL jobs.
    st = await app.status(c.id);
    assert.equal(st.artifacts[0].deep.matMode, 'completo');
    const list = await app.getOql(c.id);
    assert.equal(list.queries.length, 1);
    assert.ok(list.examples.length >= 3);
    // A query that produces no table shows MAT's message to the page only.
    const bad = await app.runOql(c.id, { query: 'SELECT x FROM Nada x' });
    for (let i = 0; i < 100; i++) { await app.queue.tick(); res = await app.getOql(c.id, { jobId: bad.jobId }); if (res.state === 'done') break; await new Promise((r) => setTimeout(r, 20)); }
    assert.equal(res.total, 0);
    assert.match(res.mat.join(' '), /Nada/);
    assert.equal((await app.getOql(c.id, { jobId: bad.jobId, forAgent: true })).mat, undefined);
  } finally {
    app.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('OQL needs a deepened HPROF', async () => {
  const s = await makeApp();
  try {
    const c = await s.app.createCase({ title: 'sem heap' }, 'agente');
    await assert.rejects(s.app.runOql(c.id, { query: 'SELECT * FROM java.lang.Thread t' }), (e) => e.code === 'invalid_input');
  } finally { s.done(); }
});

test('offline engine untouched by the new modes', () => assert.equal(typeof offlineEngine.runEngine, 'function'));

test('preflight suggests a larger Xmx for the full MAT mode, unless the user fixed one', async () => {
  const { preflight } = await import('../heap/preflight.mjs');
  const base = { dumpBytes: 1.7 * 1024 ** 3, workDir: tmpDir('jda-pf-'), docker: { available: true, memTotal: 64 * 1024 ** 3 } };
  const quick = await preflight(base);
  const full = await preflight({ ...base, matMode: 'completo' });
  assert.equal(quick.xmx, '3g');
  assert.equal(full.xmx, '5g');
  assert.equal((await preflight({ ...base, matMode: 'completo', settings: { xmxGiB: 2 } })).xmx, '2g');
});
