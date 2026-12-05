// i18n compartilhado entre o canvas (navegador) e o servidor (Node). Sem dependências.
//
// Estilo gettext: a chave é o próprio texto em português (o idioma de origem do projeto). Valores variáveis
// entram como {0}, {1}… na ordem em que aparecem. O catálogo de cada idioma mapeia o texto português para a
// tradução; uma chave sem tradução cai no português, então nada quebra enquanto a tradução está incompleta.
//
//   t('Próximo: Locks →')                      → texto fixo
//   t`Página ${p} de ${n}`                      → modelo "Página {0} de {1}" com os valores p e n
//   t('Página {0} de {1}', [p, n])               → o mesmo, com os valores explícitos

export const SOURCE_LOCALE = 'pt-BR';
export const LOCALES = ['pt-BR', 'en'];
export const LOCALE_NAMES = { 'pt-BR': 'Português (Brasil)', en: 'English' };

// "pt", "pt-PT", "pt_BR" → pt-BR; "en-US" → en; qualquer outro → null (não suportado).
export function normalizeLocale(x) {
  const s = String(x || '').trim().toLowerCase().replace('_', '-');
  if (!s) return null;
  if (s === 'pt' || s.startsWith('pt-')) return 'pt-BR';
  if (s === 'en' || s.startsWith('en-')) return 'en';
  return null;
}

// Escolhe o primeiro idioma suportado entre os candidatos (cada um pode ser uma lista estilo Accept-Language).
// Sem nenhum suportado, usa `fallback`: o inglês é a melhor aposta para quem usa um idioma que não traduzimos.
export function pickLocale(candidates, fallback = 'en') {
  for (const c of candidates) {
    if (!c) continue;
    for (const part of String(c).split(',')) {
      const n = normalizeLocale(part.split(';')[0]);
      if (n) return n;
    }
  }
  return fallback;
}

// Nomes de chave a partir das partes literais de um template: ['Página ', ' de ', ''] → 'Página {0} de {1}'.
export function keyOf(strings) {
  let k = strings[0];
  for (let i = 1; i < strings.length; i++) k += `{${i - 1}}` + strings[i];
  return k;
}

export function format(template, params) {
  if (!params || !params.length) return template;
  return template.replace(/\{(\d+)\}/g, (m, i) => (i < params.length ? String(params[i] ?? '') : m));
}

// Cria uma função de tradução para um catálogo. `render` converte cada valor antes da interpolação (o servidor
// usa isso para traduzir mensagens aninhadas no mesmo idioma).
export function makeT(catalog, render = (v) => v) {
  const lookup = (key) => (catalog && Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : key);
  function t(first, ...rest) {
    if (Array.isArray(first) && Object.prototype.hasOwnProperty.call(first, 'raw')) {
      return format(lookup(keyOf(first)), rest.map(render));
    }
    const params = Array.isArray(rest[0]) ? rest[0] : rest;
    return format(lookup(String(first)), params.map(render));
  }
  t.has = (key) => !!(catalog && Object.prototype.hasOwnProperty.call(catalog, key));
  return t;
}
