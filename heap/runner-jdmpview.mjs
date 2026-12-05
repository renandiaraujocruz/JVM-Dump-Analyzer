import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { tr } from '../i18n/server.mjs';

const commands = path.join(path.dirname(fileURLToPath(import.meta.url)), 'docker', 'phd.cmds');

export async function runNativePhd({ executable, inputPath, outDir, signal, onLine }) {
  const timeout = AbortSignal.timeout(6 * 3600000);
  const child = spawn(executable, ['-core', inputPath, '-cmdfile', commands], {
    cwd: outDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  onLine?.('JDA-PHASE jdmpview');
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(Object.assign(
      new Error(tr`jdmpview terminou com código ${code}; consulte phd-errors.txt na pasta de trabalho do caso`),
      { code: 'engine_failed' },
    )));
  });
  try {
    await Promise.all([
      pipeline(child.stdout, fs.createWriteStream(path.join(outDir, 'phd-info.txt'))),
      pipeline(child.stderr, fs.createWriteStream(path.join(outDir, 'phd-errors.txt'))),
      exit,
    ]);
  } catch (e) {
    if (!child.killed) child.kill();
    if (signal?.aborted) throw Object.assign(new Error('cancelado'), { code: 'cancelled' });
    if (timeout.aborted) throw Object.assign(new Error(tr('jdmpview excedeu o tempo limite')), { code: 'engine_timeout' });
    if (e.code === 'ENOENT' || e.code === 'EACCES') throw Object.assign(new Error(tr('não foi possível iniciar o jdmpview configurado; verifique o arquivo e as permissões')), { code: 'engine_unavailable' });
    throw e;
  }
  return { warnings: [tr('PHD processado por jdmpview local, sem isolamento de contêiner ou limite de recursos do Docker.')] };
}
