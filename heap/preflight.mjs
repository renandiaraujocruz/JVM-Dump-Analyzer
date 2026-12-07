// Heap preflight: measures before starting. Outside the budget the job does not start and the UI shows numbers.
import fs from 'node:fs/promises';
import os from 'node:os';
import { tr } from '../i18n/server.mjs';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

// matMode "completo" also runs MAT's standard reports: on a 1.7 GB JBoss dump (2,900 class loaders) Top Components did
// not finish in 35 min with Xmx 2g (1.2x the dump) and the whole run took 19 min with 8g. Hence the larger suggestion.
export const XMX_FACTOR = { rapido: 1.2, completo: 2.5 };

export async function preflight({ dumpBytes, workDir, docker, settings = {}, native = false, matMode = 'rapido' }) {
  const checks = [];
  let freeDisk = null;
  try { const s = await fs.statfs(workDir); freeDisk = Number(s.bavail) * Number(s.bsize); } catch { /* unsupported */ }
  // MAT indexes are roughly 0.3–0.6× the dump; the report and copies are small.
  const needDisk = Math.ceil(dumpBytes * 0.7) + 200 * MiB;
  checks.push({ id: 'disk', label: tr('Disco livre no workspace'), need: needDisk, have: freeDisk, ok: freeDisk == null || freeDisk >= needDisk });
  const suggested = Math.max(1 * GiB, Math.ceil((dumpBytes * (XMX_FACTOR[matMode] || XMX_FACTOR.rapido)) / GiB) * GiB);
  const xmxBytes = settings.xmxGiB ? settings.xmxGiB * GiB : suggested;
  const memLimit = xmxBytes + 768 * MiB;
  const dockerMem = docker && docker.memTotal ? docker.memTotal : null;
  if (!native) checks.push({ id: 'docker-mem', label: tr('Memória do Docker'), need: memLimit, have: dockerMem, ok: dockerMem == null || dockerMem >= memLimit });
  const free = os.freemem();
  checks.push({ id: 'ram', label: tr('RAM livre na máquina'), need: memLimit, have: free, ok: true, advisory: free < memLimit ? (native ? tr('pouca RAM livre: a análise local pode ficar lenta') : tr('pouca RAM livre: a análise pode ficar lenta ou o Docker pode encerrar o contêiner')) : null });
  const ok = checks.every((c) => c.ok);
  return { ok, xmx: native ? null : `${Math.round(xmxBytes / GiB)}g`, xmxBytes, memLimitBytes: memLimit, suggestedXmxBytes: suggested, checks };
}
