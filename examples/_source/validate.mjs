// Loads every example case into a throwaway data folder and prints the findings the rules produce, so you can
// check that each case shows the problem it is meant to show. Heap dumps are attached but not analyzed here
// (deep analysis needs Docker and the MAT engine); open them in the canvas and use "Deep analysis".
//
//   docker run --rm -v "$PWD:/w:ro" -w /w node:22-alpine node examples/_source/validate.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../app/create-app.mjs';
import { withLocale } from '../../i18n/server.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jda-examples-'));
const app = createApp({ dataDir, startQueue: false });
const locale = process.env.JDA_LOCALE || 'en';
await app.updateSettings({ allowedRoots: [root] });

// Pool capacity a user would enter for the saturated-pool cases (agent action "configure").
const POOL_CAPACITY = { 'http-nio-8080-exec': 10, 'default task': 10, 'WebContainer :': 10 };

const only = process.argv[2] || '';
const dirs = fs.readdirSync(root).filter((d) => /^\d\d-/.test(d) && d.includes(only)).sort();
let failures = 0;
for (const dir of dirs) {
  const caseDir = path.join(root, dir);
  const files = fs.readdirSync(caseDir).filter((f) => !/^README/.test(f)).sort();
  const c = await app.createCase({ title: dir });
  if (dir.startsWith('12-')) await app.configureCase(c.id, { poolCapacity: POOL_CAPACITY });
  for (const f of files) await app.addArtifactByPath(c.id, { path: path.join(caseDir, f) });
  const st = await app.status(c.id);
  const errors = st.artifacts.filter((a) => a.status === 'error').map((a) => `${a.label}: ${a.error?.message}`);
  const res = await app.query(c.id, { kind: 'findings', pageSize: 100 });
  const ov = await app.getOverview(c.id);
  console.log(`\n=== ${dir}  (${files.join(', ')})`);
  for (const e of errors) { console.log(`  ERROR ${e}`); failures++; }
  await withLocale(locale, async () => {
    const rows = JSON.parse(JSON.stringify(res.rows));
    for (const f of rows) console.log(`  [${f.status}] ${f.author}: ${f.claim}`);
    if (!rows.length) console.log('  (no automatic findings)');
    const nat = JSON.parse(JSON.stringify(ov));
    if (process.env.VERBOSE) for (const k of nat.know || []) console.log(`  know: ${typeof k === 'string' ? k : k.text}`);
  });
}
app.close();
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failures ? `\n${failures} artifact(s) failed` : '\nall artifacts parsed');
process.exit(failures ? 1 : 0);
