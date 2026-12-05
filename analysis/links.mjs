// Closed vocabulary of typed links (DEC-01/DA-1). The product never says "dona", "código responsável" or
// "causou": a link states what was observed and how strongly.
import { tr } from '../i18n/server.mjs';

export const LINK_TYPES = {
  referencesFromFrame: { label: tr('referenciado por frame'), help: 'link.referencesFromFrame' },
  dominates: { label: tr('retido por esta thread'), help: 'link.dominates' },
  hasPathToRoot: { label: tr('caminho até a raiz'), help: 'link.hasPathToRoot' },
  allocatedBytesSinceGc: { label: tr('bytes alocados desde o GC'), help: 'link.allocatedBytesSinceGc' },
  allocationSample: { label: tr('amostra de alocação (JFR)'), help: 'link.allocationSample' },
  possiblySameThread: { label: tr('possivelmente a mesma thread'), help: 'link.possiblySameThread' },
  tenta_adquirir: { label: tr('tenta adquirir'), help: 'link.tenta_adquirir' },
  liberou_em_wait: { label: tr('liberou em wait()'), help: 'link.liberou_em_wait' },
  estacionada_em: { label: tr('estacionada em'), help: 'link.estacionada_em' },
  possui_monitor: { label: tr('detém o monitor'), help: 'link.possui_monitor' },
  possui_sincronizador: { label: tr('detém o sincronizador'), help: 'link.possui_sincronizador' },
};

export const LINK_STATES = {
  demonstrado: tr('a ferramenta provou a relação (ex.: dominância no grafo do heap, lock listado pela JVM)'),
  corroborado: tr('duas fontes independentes apontam a mesma relação'),
  'possível': tr('há indício, mas outra explicação cabe nos mesmos dados'),
  'não atribuível': tr('os artefatos não permitem ligar o item a uma thread ou frame'),
};

export const FORBIDDEN_TERMS = [/\bdon[ao]s?\b/i, /c[óo]digo respons[áa]vel/i, /\bcausou\b/i];

export function link(type, from, to, state, extra = {}) {
  if (!LINK_TYPES[type]) throw new Error(tr`tipo de elo desconhecido: ${type}`);
  if (!LINK_STATES[state]) throw new Error(tr`estado de elo desconhecido: ${state}`);
  return { type, label: LINK_TYPES[type].label, from, to, state, ...extra };
}
