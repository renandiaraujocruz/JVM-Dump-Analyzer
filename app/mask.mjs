// Masking applied to any free text that may carry personal or secret data (thread names, OQL-derived
// labels, javacore lines). The UI shows masked values by default; "revelar" is browser-only and never persisted.

const RULES = [
  [/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '«cpf»'],
  [/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, '«cnpj»'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '«email»'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '«jwt»'],
  [/((?:pass(?:word)?|senha|secret|token|api[_-]?key|credential|pwd)[\w.-]*\s*[=:]\s*)\S+/gi, '$1«oculto»'],
  [/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/=._-]{8,}/g, '«credencial»'],
  [/\b\d{11,}\b/g, '«número»'],
  [/\b[0-9a-f]{32,}\b/gi, '«hex»'],
];

export function maskText(s) {
  if (typeof s !== 'string') return s;
  let out = s;
  for (const [re, rep] of RULES) out = out.replace(re, rep);
  return out;
}

export function sanitizeName(s, max = 160) {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return maskText(s.replace(/[\u0000-\u001f\u007f]/g, ' ')).slice(0, max);
}
