// Single finding contract for rules, the user and the agent (DEC-02).
import { LINK_TYPES, LINK_STATES, FORBIDDEN_TERMS } from './links.mjs';
import { tr } from '../i18n/server.mjs';

export const FINDING_STATUS = ['observação', 'hipótese', 'confirmado', 'descartado'];
export const EVIDENCE_KINDS = ['thread', 'monitor', 'class', 'object', 'snapshot', 'histogram', 'artifact', 'heap', 'gc', 'native'];
export const VIEWS = ['overview', 'artifacts', 'threads', 'locks', 'memory', 'findings', 'matrix', 'flame', 'native'];

class FindingError extends Error { constructor(m) { super(m); this.code = 'invalid_finding'; } }

const str = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.length <= max;
const strList = (v, max = 20) => Array.isArray(v) && v.length <= max && v.every((x) => str(x, 1, 600));

export function checkForbidden(text) {
  for (const re of FORBIDDEN_TERMS) {
    if (re.test(text)) {
      throw new FindingError(tr`termo proibido em "${text.slice(0, 60)}…": descreva a relação com um elo tipado (${Object.values(LINK_TYPES).map((l) => l.label).join(', ')})`);
    }
  }
}

/** Validates the full contract. Throws with a message telling exactly what is missing. */
export function validateFinding(f, { snapshotIds = new Set() } = {}) {
  if (!f || typeof f !== 'object') throw new FindingError('achado ausente');
  const missing = [];
  if (!str(f.claim, 10, 600)) missing.push('claim (10–600 caracteres)');
  if (!FINDING_STATUS.includes(f.status)) missing.push(`status (${FINDING_STATUS.join(' | ')})`);
  if (!Array.isArray(f.links)) missing.push(tr('links (lista; pode ser vazia só se evidence tiver itens)'));
  if (!Array.isArray(f.evidence) || !f.evidence.length) missing.push(tr('evidence (ao menos 1 item)'));
  if (!strList(f.searchedNotFound)) missing.push(tr('searchedNotFound (lista do que se procurou e não se achou; pode ser vazia)'));
  if (!str(f.falsifier, 5, 600)) missing.push(tr('falsifier (o que mostraria que o achado está errado)'));
  if (!strList(f.limits) || !f.limits.length) missing.push(tr('limits (ao menos 1 limite)'));
  if (!str(f.nextStep, 5, 600)) missing.push('nextStep');
  if (missing.length) throw new FindingError(tr('contrato do achado incompleto: ') + missing.join('; '));
  for (const l of f.links) {
    if (!l || !LINK_TYPES[l.type]) throw new FindingError(tr`links[].type deve ser um de: ${Object.keys(LINK_TYPES).join(', ')}`);
    if (!LINK_STATES[l.state]) throw new FindingError(tr`links[].state deve ser um de: ${Object.keys(LINK_STATES).join(', ')}`);
    if (!str(l.from, 1, 300) || !str(l.to, 1, 300)) throw new FindingError(tr('links[].from e links[].to são obrigatórios'));
  }
  for (const e of f.evidence) {
    if (!e || !EVIDENCE_KINDS.includes(e.kind)) throw new FindingError(tr`evidence[].kind deve ser um de: ${EVIDENCE_KINDS.join(', ')}`);
    if (!str(e.ref, 1, 300)) throw new FindingError(tr('evidence[].ref é obrigatório'));
    if (e.snapshotId != null && snapshotIds.size && !snapshotIds.has(e.snapshotId)) throw new FindingError(`evidence[].snapshotId desconhecido: ${e.snapshotId}`);
  }
  if (f.status === 'confirmado' && !f.links.some((l) => l.state === 'demonstrado' || l.state === 'corroborado')) {
    throw new FindingError(tr('"confirmado" exige ao menos um elo demonstrado ou corroborado'));
  }
  for (const t of [f.claim, f.falsifier, f.nextStep, ...f.limits]) checkForbidden(t);
  if (f.focus != null) {
    if (typeof f.focus !== 'object' || (f.focus.view && !VIEWS.includes(f.focus.view))) throw new FindingError(tr`focus.view deve ser um de: ${VIEWS.join(', ')}`);
  }
  return {
    claim: f.claim.trim(), status: f.status,
    links: f.links.map((l) => ({ type: l.type, label: LINK_TYPES[l.type].label, from: l.from, to: l.to, state: l.state })),
    evidence: f.evidence.map((e) => ({ kind: e.kind, ref: e.ref, ...(e.snapshotId ? { snapshotId: e.snapshotId } : {}), ...(str(e.note, 1, 300) ? { note: e.note } : {}) })),
    searchedNotFound: f.searchedNotFound, falsifier: f.falsifier.trim(), limits: f.limits, nextStep: f.nextStep.trim(),
    focus: f.focus ? { view: f.focus.view || 'findings', filter: typeof f.focus.filter === 'string' ? f.focus.filter.slice(0, 200) : undefined, selection: typeof f.focus.selection === 'string' ? f.focus.selection.slice(0, 300) : undefined, snapshotId: typeof f.focus.snapshotId === 'string' ? f.focus.snapshotId : undefined } : null,
  };
}
