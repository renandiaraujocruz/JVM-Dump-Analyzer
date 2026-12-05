// JSON thread dump from `jcmd <pid> Thread.dump_to_file -format=json` (JDK 21+). Lists virtual threads,
// but has no thread states, locks or CPU: the capabilities say so.
import { parseFrame, finishThread, assignHomonyms } from './model.mjs';
import { tr } from '../i18n/server.mjs';

export function looksLikeJsonThreadDump(text) {
  return /^\s*\{\s*"threadDump"\s*:/.test(text);
}

export function parseJsonThreadDump(text, { artifactId = 'a', label = 'thread dump JSON' } = {}) {
  let doc;
  try { doc = JSON.parse(text); } catch { throw Object.assign(new Error(tr('JSON inválido')), { code: 'parse_error' }); }
  const td = doc && doc.threadDump;
  if (!td || !Array.isArray(td.threadContainers)) throw Object.assign(new Error(tr('não é um Thread.dump_to_file JSON')), { code: 'parse_error' });
  const threads = [];
  for (const c of td.threadContainers) {
    for (const t of c.threads || []) {
      const virt = !!t.virtual || /VirtualThread|ForkJoinPool/.test(c.container || '') && !t.name;
      threads.push(finishThread({
        name: typeof t.name === 'string' && t.name.length ? t.name : `(virtual #${t.tid})`,
        javaTid: t.tid != null ? String(t.tid) : null, nid: null, daemon: false, virtual: virt,
        container: typeof c.container === 'string' ? c.container.slice(0, 200) : null,
        state: 'UNKNOWN', stateDetail: tr('não informado no JSON'), stateRaw: null,
        cpuMs: null, elapsedS: null,
        frames: (t.stack || []).map((f) => parseFrame(String(f).replace(/^[\w.]+(?:@[^/]+)?\//, ''))),
        waitingToLock: null, locked: [], parkedOn: null, waitingOn: null, ownable: [], allocBytesSinceGc: null,
      }));
    }
  }
  assignHomonyms(threads);
  return [{
    id: `${artifactId}-s0`, artifactId, index: 0, label, kind: 'threaddump', vm: 'hotspot',
    jvm: td.runtimeVersion || null, time: td.time || null, threads, deadlocks: [],
    capabilities: {
      threads: 'supported', stacks: 'supported', monitors: 'unavailable', ownableSynchronizers: 'unavailable',
      cpu: 'unavailable', allocation: 'unavailable', heap: 'unavailable', virtualThreads: 'supported',
    },
    warnings: [{ code: 'json_no_states', text: tr('O formato JSON não traz estado, locks nem CPU das threads; use-o para cobertura (inclui virtual threads), não para contenção.') }],
  }];
}
