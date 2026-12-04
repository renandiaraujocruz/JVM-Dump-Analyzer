// Closed vocabulary of typed links (DEC-01/DA-1). The product never says "dona", "código responsável" or
// "causou": a link states what was observed and how strongly.

export const LINK_TYPES = {
  referencesFromFrame: { label: 'referenciado por frame', help: 'link.referencesFromFrame' },
  dominates: { label: 'retido por esta thread', help: 'link.dominates' },
  hasPathToRoot: { label: 'caminho até a raiz', help: 'link.hasPathToRoot' },
  allocatedBytesSinceGc: { label: 'bytes alocados desde o GC', help: 'link.allocatedBytesSinceGc' },
  allocationSample: { label: 'amostra de alocação (JFR)', help: 'link.allocationSample' },
  possiblySameThread: { label: 'possivelmente a mesma thread', help: 'link.possiblySameThread' },
  tenta_adquirir: { label: 'tenta adquirir', help: 'link.tenta_adquirir' },
  liberou_em_wait: { label: 'liberou em wait()', help: 'link.liberou_em_wait' },
  estacionada_em: { label: 'estacionada em', help: 'link.estacionada_em' },
  possui_monitor: { label: 'detém o monitor', help: 'link.possui_monitor' },
  possui_sincronizador: { label: 'detém o sincronizador', help: 'link.possui_sincronizador' },
};

export const LINK_STATES = {
  demonstrado: 'a ferramenta provou a relação (ex.: dominância no grafo do heap, lock listado pela JVM)',
  corroborado: 'duas fontes independentes apontam a mesma relação',
  'possível': 'há indício, mas outra explicação cabe nos mesmos dados',
  'não atribuível': 'os artefatos não permitem ligar o item a uma thread ou frame',
};

export const FORBIDDEN_TERMS = [/\bdon[ao]s?\b/i, /c[óo]digo respons[áa]vel/i, /\bcausou\b/i];

export function link(type, from, to, state, extra = {}) {
  if (!LINK_TYPES[type]) throw new Error(`tipo de elo desconhecido: ${type}`);
  if (!LINK_STATES[state]) throw new Error(`estado de elo desconhecido: ${state}`);
  return { type, label: LINK_TYPES[type].label, from, to, state, ...extra };
}
