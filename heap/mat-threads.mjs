// Adapter for MAT's "<prefix>.threads" file (MAT 1.17): per thread object, its stack frames and the object ids
// referenced as locals by each frame ("line" = 0-based frame index).
import { normAddr } from '../analysis/model.mjs';

export const THREADS_FORMAT = 'mat-1.17-threads';

/** MAT frame "pkg.C.m(Ljava/lang/Object;)V (C.java:12)" → "pkg.C.m(C.java:12)". */
export function matFrameText(s) {
  const m = /^(.+?)\(.*?\)\S*\s+\((.*)\)\s*$/.exec(s.trim());
  if (!m) return s.trim();
  let loc = m[2] || 'Unknown Source';
  if (/Native Method/.test(loc)) loc = 'Native Method';
  return `${m[1]}(${loc})`;
}

export function parseThreadsFile(text) {
  const threads = [];
  let cur = null;
  let inLocals = false;
  for (const line of text.split(/\r\n|\n|\r/)) {
    let m = /^Thread (0x[0-9a-fA-F]+)\s*$/.exec(line);
    if (m) { cur = { address: normAddr(m[1]), frames: [], locals: [] }; threads.push(cur); inLocals = false; continue; }
    if (!cur) continue;
    m = /^\s+at (.+)$/.exec(line);
    if (m && !inLocals) { cur.frames.push(matFrameText(m[1])); continue; }
    if (/^\s+locals:\s*$/.test(line)) { inLocals = true; continue; }
    m = /objectId=(0x[0-9a-fA-F]+), line=(\d+)/.exec(line);
    if (m && inLocals) {
      const frame = Number(m[2]); // 0-based frame index (verified: "this" of frame 1 is the lambda object)
      const address = normAddr(m[1]);
      if (address !== cur.address && !cur.locals.some((l) => l.address === address && l.frame === frame)) cur.locals.push({ address, frame });
    }
  }
  return threads;
}
