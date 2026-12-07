'use strict';
import { createAssistant } from './assistant.js';
import { makeT, pickLocale, normalizeLocale, LOCALES, LOCALE_NAMES } from '/i18n/core.mjs';
// JVM Dump Analyzer — client. Vanilla JS; every untrusted value goes through textContent (never innerHTML).

// ---------- idioma ----------
// Ordem: escolha salva em Configurações → idioma do VS Code/navegador → inglês. O catálogo é carregado antes de
// qualquer texto ser montado; textos sem tradução aparecem em português (idioma de origem).
const savedLocale = await fetch('/api/settings', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((x) => x && normalizeLocale(x.locale)).catch(() => null);
const LOCALE = savedLocale || pickLocale([...(navigator.languages || []), navigator.language]);
const CATALOG = LOCALE === 'pt-BR' ? {} : await fetch(`/i18n/${LOCALE}.json`).then((r) => r.json()).catch(() => ({}));
const _t = makeT(CATALOG);
document.documentElement.lang = LOCALE;
// Textos fixos de index.html: data-i18n traduz o texto; data-i18n-attr="aria-label title" traduz atributos.
for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = _t(el.textContent.trim());
for (const el of document.querySelectorAll('[data-i18n-attr]')) for (const a of el.dataset.i18nAttr.split(/\s+/)) if (el.hasAttribute(a)) el.setAttribute(a, _t(el.getAttribute(a)));

(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const params = new URLSearchParams(location.search);
  const S = {
    iid: (params.get('instance') || 'navegador').slice(0, 128), caseId: null, view: 'artifacts', cases: [], settings: null, health: null,
    profiles: [], status: null, help: {}, focusAt: null, focusFinding: null, sel: null, renderTok: 0,
    thr: { snapshotId: null, filter: {}, sort: 'name', order: 'asc', page: 1, group: false },
    lk: { snapshotId: null, filter: {}, page: 1, limit: 80, zoom: 0.8, hidden: [] },
    mx: { filter: {}, limit: 400, zoom: 1, hidden: [] },
    mem: { filter: {}, sort: 'bytes', order: 'desc', page: 1, objPage: 1, domPage: 1 },
    fd: { status: '' }, flame: { mode: 'top-down', snapshotId: null, includeIdle: false, zoom: null, width: 1600 },
  };
  const graphLayouts = new WeakMap();
  const graphObserver = new ResizeObserver((entries) => {
    for (const { target } of entries) graphLayouts.get(target)?.();
  });
  const assistant = createAssistant({ h, helpBtn, api, _t, navigate: navigateGuide, resolve: resolveGuideTarget,
    context: () => ({ instanceId: S.iid, caseId: S.caseId, view: S.view,
      snapshotId: ({ threads: S.thr, locks: S.lk, flame: S.flame }[S.view] || {}).snapshotId || undefined,
      selection: S.sel || undefined }) });

  const TYPE_LABEL = {
    'threaddump-hotspot': _t('Thread dump HotSpot'), 'threaddump-json': _t('Thread dump JSON'), javacore: _t('javacore OpenJ9'), histogram: _t('Histograma'),
    gclog: _t('GC log'), nmt: _t('NMT'), hprof: _t('Heap dump HPROF'), phd: _t('Heap dump PHD'), jfr: _t('JFR'), systemdump: _t('System dump'),
  };
  const ROLES = ['request-worker', 'event-loop', 'executor', 'scheduler', 'fork-join', 'db-pool', 'messaging', 'orb', 'connector-io', 'app-server-internal', 'jvm-internal', 'main', 'application'];
  const STATES = ['RUNNABLE', 'BLOCKED', 'WAITING', 'TIMED_WAITING', 'PARKED', 'NEW', 'TERMINATED'];
  const LINK_COLOR = { tenta_adquirir: 'var(--bad)', estacionada_em: 'var(--st-parked)', liberou_em_wait: 'var(--st-waiting)', possui_monitor: 'var(--ok)', possui_sincronizador: 'var(--ok)' };
  // Flame graph: o código da aplicação é o que interessa, então ele leva a cor quente e saturada; JDK fica neutro.
  const FLAME = { jdk: { h: 36, s: 18, l: 62 }, lib: { h: 205, s: 55, l: 60 }, app: { h: 10, s: 74, l: 58 } };
  const STATE_COLOR = { RUNNABLE: 'var(--st-runnable)', BLOCKED: 'var(--st-blocked)', WAITING: 'var(--st-waiting)', TIMED_WAITING: 'var(--st-timed)', PARKED: 'var(--st-parked)' };

  // ---------- helpers ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElementNS(attrs && attrs.svg ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml', tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false || k === 'svg') continue;
        if (k === 'text') el.textContent = String(v);
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'class') el.setAttribute('class', v);
        else if (k === 'style') el.style.cssText = v; // CSSOM: allowed under style-src 'self'
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }
  const STATUS_PT = { ready: _t('pronto'), added: _t('anexado (aguarda análise)'), error: _t('erro'), pending: _t('pendente'), needs_deep: _t('precisa aprofundar'), unsupported: _t('sem analisador') };
  const CAP_PT = { threads: _t('threads'), stacks: _t('stacks'), monitors: _t('monitores'), ownableSynchronizers: _t('sincronizadores (j.u.c.)'), cpu: _t('CPU por thread'), allocation: _t('alocação por thread'), heap: _t('heap'), virtualThreads: _t('virtual threads'), retained: _t('tamanho retido'), heapThreads: _t('threads no heap'), locals: _t('locais por frame'), shallow: _t('bytes rasos'), instances: _t('instâncias'), pauses: _t('pausas de GC'), native: _t('memória nativa') };
  const WARN_PT = { virtual_threads_coverage: _t('pode faltar virtual threads'), no_ownable: _t('dump sem -l (sem sincronizadores)'), ownable_partial: _t('sincronizadores parciais'), json_no_states: _t('JSON sem estados/locks') };
  const s = (tag, attrs = {}, ...kids) => h(tag, { ...attrs, svg: true }, ...kids);
  const fmtB = (n) => {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n); const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']; let i = 0; let v = a;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (n < 0 ? '−' : '') + (i ? v.toFixed(v < 10 ? 2 : 1) : v) + ' ' + u[i];
  };
  const fmtN = (n) => (n == null || !Number.isFinite(n) ? '—' : n.toLocaleString(LOCALE));
  const fmtMs = (n) => (n == null ? '—' : n >= 1000 ? (n / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + ' s' : Math.round(n).toLocaleString(LOCALE) + ' ms');
  const say = (t) => { $('#status').textContent = t; };
  const stChip = (st) => h('span', { class: `st st-${st || 'x'}`, text: st || '—' });

  async function api(method, url, body, raw) {
    const opt = { method, headers: { 'X-JDA-Locale': LOCALE }, credentials: 'same-origin' };
    if (raw) { opt.body = raw; opt.headers['Content-Type'] = 'application/octet-stream'; }
    else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
    const r = await fetch(url, opt);
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.text();
    if (!r.ok) { const e = new Error((data && data.error && data.error.message) || `HTTP ${r.status}`); e.code = data && data.error && data.error.code; e.status = r.status; throw e; }
    return data;
  }
  const C = (p) => `/api/cases/${encodeURIComponent(S.caseId)}/${p}`;

  // ---------- help / tooltips (Grafana-style: hover/focus summary, "Saiba mais" detail) ----------
  function helpBtn(key) {
    const e = S.help[key];
    // O "i" é desenhado (ponto + haste) em vez de vir de uma fonte: assim fica no centro óptico do círculo
    // em qualquer família/tamanho de fonte do VS Code.
    return h('button', { type: 'button', class: 'help', 'data-help': key, 'aria-label': _t`Ajuda: ${e ? e.t : key}` },
      h('svg', { svg: true, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('circle', { svg: true, cx: '8', cy: '4.6', r: '1.25' }), h('rect', { svg: true, x: '6.85', y: '7', width: '2.3', height: '5.6', rx: '1' })));
  }
  const lab = (text, key) => h('span', null, typeof text === 'string' ? _t(text) : text, helpBtn(key));
  function showTip(btn) {
    const e = S.help[btn.dataset.help];
    const tip = $('#tip');
    tip.replaceChildren(h('b', { text: e ? e.t : btn.dataset.help }), e ? `${e.what} ${e.read}` : _t('Sem ajuda cadastrada.'), h('div', { class: 'muted', text: _t('Clique para saber mais.') }));
    tip.hidden = false;
    const r = btn.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 400, Math.max(8, r.left - 10));
    const y = r.bottom + 6 + tip.offsetHeight > window.innerHeight ? r.top - tip.offsetHeight - 6 : r.bottom + 6;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function openHelp(key) {
    const e = S.help[key];
    if (!e) return;
    $('#helpTitle').textContent = e.t;
    const sec = [[_t('O que é'), e.what], [_t('Como ler'), e.read], [_t('Valor esperado'), e.expected], [_t('Armadilha'), e.pitfall], [_t('Fonte e momento'), e.source], [_t('O que este dado não prova'), e.notProve]];
    $('#helpBody').replaceChildren(...sec.filter(([, v]) => v).flatMap(([t, v]) => [h('h4', { text: t }), h('p', { text: v })]));
    $('#helpDlg').showModal();
  }
  document.addEventListener('mouseover', (ev) => { const b = ev.target.closest && ev.target.closest('.help'); if (b) showTip(b); });
  document.addEventListener('mouseout', (ev) => { if (ev.target.closest && ev.target.closest('.help')) $('#tip').hidden = true; });
  document.addEventListener('focusin', (ev) => { if (ev.target.classList && ev.target.classList.contains('help')) showTip(ev.target); });
  document.addEventListener('focusout', (ev) => { if (ev.target.classList && ev.target.classList.contains('help')) $('#tip').hidden = true; });
  document.addEventListener('click', (ev) => { const b = ev.target.closest && ev.target.closest('.help'); if (b) { ev.preventDefault(); ev.stopPropagation(); $('#tip').hidden = true; openHelp(b.dataset.help); } }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') $('#tip').hidden = true; });

  // ---------- generic table ----------
  function table({ cols, rows, sort, order, onSort, onRow, rowKey, selected, caption, cls }) {
    const thead = h('thead', null, h('tr', null, cols.map((c) => {
      const active = sort === c.k;
      const label = c.sortable ? h('button', { type: 'button', class: 'sort', onclick: () => onSort(c.k), text: _t(c.label) + (active ? (order === 'asc' ? ' ▲' : ' ▼') : '') }) : _t(c.label);
      return h('th', { scope: 'col', class: c.num ? 'num' : null, 'aria-sort': active ? (order === 'asc' ? 'ascending' : 'descending') : null }, h('span', { class: 'th-l' }, label, helpBtn(c.help)), c.filter || null);
    })));
    const tbody = h('tbody', null, rows.map((r) => {
      const key = rowKey ? rowKey(r) : null;
      const tr = h('tr', { class: key && key === selected ? 'sel' : null, tabindex: onRow ? '0' : null, 'data-key': key });
      if (onRow) { tr.addEventListener('click', () => onRow(r)); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRow(r); } }); }
      for (const c of cols) { const v = c.render ? c.render(r) : r[c.k]; tr.append(h('td', { class: (c.num ? 'num ' : '') + (c.mono ? 'mono' : '') }, v == null ? '—' : v)); }
      return tr;
    }));
    return h('table', { class: cls || null, 'data-guide': { Threads: 'threads-table', Locks: 'lock-table' }[caption] }, caption ? h('caption', { class: 'sr', text: _t(caption) }) : null, thead, tbody);
  }
  // Paginação: anterior/próxima, números das páginas próximas (com primeira e última sempre visíveis) e a faixa de
  // itens exibida. Os botões ficam em posições fixas para não "andarem" sob o cursor ao trocar de página.
  function pager(res, onPage, label = _t('Paginação')) {
    const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
    const cur = Math.min(Math.max(1, res.page), pages);
    const first = res.total ? (cur - 1) * res.pageSize + 1 : 0;
    const last = Math.min(res.total, cur * res.pageSize);
    const want = new Set([1, pages, cur - 1, cur, cur + 1].filter((p) => p >= 1 && p <= pages));
    if (cur <= 3) [2, 3, 4].forEach((p) => p <= pages && want.add(p));
    if (cur >= pages - 2) [pages - 1, pages - 2, pages - 3].forEach((p) => p >= 1 && want.add(p));
    const nums = [];
    let prev = 0;
    for (const p of [...want].sort((a, b) => a - b)) {
      if (p - prev > 1) nums.push(h('span', { class: 'pg-gap', 'aria-hidden': 'true', text: '…' }));
      nums.push(h('button', { type: 'button', class: `pg-num${p === cur ? ' on' : ''}`, 'aria-current': p === cur ? 'page' : null, 'aria-label': _t`Página ${p}`, onclick: () => p !== cur && onPage(p), text: fmtN(p) }));
      prev = p;
    }
    return h('div', { class: 'pager', role: 'navigation', 'aria-label': label },
      h('button', { type: 'button', class: 'pg-step', disabled: cur <= 1, onclick: () => onPage(cur - 1), 'aria-label': _t('Página anterior'), text: _t('‹ Anterior') }),
      pages > 1 ? h('span', { class: 'pg-nums' }, nums) : null,
      h('button', { type: 'button', class: 'pg-step', disabled: cur >= pages, onclick: () => onPage(cur + 1), 'aria-label': _t('Próxima página'), text: _t('Próxima ›') }),
      h('span', { class: 'pg-info' }, res.total ? _t`${fmtN(first)}–${fmtN(last)} de ${fmtN(res.total)} itens` : _t('nenhum item')));
  }
  const field = (label, key, control) => h('label', null, h('span', null, _t(label), helpBtn(key)), control);
  function select(opts, value, onchange, aria) {
    const el = h('select', { 'aria-label': aria && _t(aria), onchange: (e) => onchange(e.target.value) }, opts.map(([v, t]) => h('option', { value: v, text: _t(String(t)) })));
    el.value = value == null ? '' : value;
    return el;
  }
  // ---------- painéis expansíveis (tela cheia) ----------
  const plainText = (el) => [...el.childNodes].filter((c) => !(c.classList && c.classList.contains('help'))).map((c) => c.textContent).join('').trim();
  function xpTitle(el) {
    if (el.dataset.xpTitle) return el.dataset.xpTitle;
    for (let n = el; n && n.id !== 'main'; n = n.parentElement) {
      for (let p = n.previousElementSibling; p; p = p.previousElementSibling) if (/^H[23]$/.test(p.tagName)) return plainText(p).replace(/^\d+\s*·\s*/, '');
    }
    const cap = el.querySelector(':scope > caption');
    return cap ? cap.textContent : _t('Detalhe');
  }
  function setXp(wrap, on) {
    const btn = wrap.querySelector(':scope > .xp-head .xp-btn');
    wrap.classList.toggle('full', on);
    btn.setAttribute('aria-expanded', String(on));
    btn.setAttribute('aria-label', `${on ? _t('Fechar tela cheia') : _t('Expandir para tela cheia')}: ${wrap.dataset.xpT}`);
    btn.querySelector('.xp-ico').textContent = on ? '✕' : '⤢';
    btn.querySelector('.xp-lbl').textContent = on ? _t('Fechar') : _t('Expandir');
    document.body.classList.toggle('xp-open', !!document.querySelector('.xp.full'));
  }
  function toggleXp(wrap, force) {
    const on = force ?? !wrap.classList.contains('full');
    for (const o of document.querySelectorAll('.xp.full')) if (o !== wrap) setXp(o, false);
    setXp(wrap, on);
    S.xpKey = on ? wrap.dataset.xpKey : null;
    if (on) wrap.querySelector('.xp-body').scrollTop = 0;
  }
  // ---------- colunas redimensionáveis ----------
  // Toda tabela ganha uma alça na borda direita de cada cabeçalho: arrastar muda a largura, setas ←/→ com foco na
  // alça ajustam de 16 em 16 px e duplo clique devolve a tabela às larguras automáticas. Na primeira mudança a
  // tabela passa a layout fixo com as larguras atuais congeladas, para que encolher uma coluna funcione de verdade.
  // As larguras ficam guardadas por vista + tabela e sobrevivem a paginação, filtros e reabrir a vista.
  const colWidths = new Map();
  const MIN_COL = 48;
  function tableKey(tbl) {
    const xp = tbl.closest('.xp');
    const name = (xp && xp.dataset.xpT) || tbl.querySelector(':scope > caption')?.textContent || 'tabela';
    const where = tbl.closest('#drawer') ? 'detalhe' : S.view;
    return `${where}|${name}|${tbl.tHead.rows[0].cells.length}`;
  }
  function applyWidths(tbl, widths) {
    const ths = [...tbl.tHead.rows[0].cells];
    ths.forEach((th, i) => { th.style.width = `${widths[i]}px`; });
    tbl.style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
    tbl.classList.add('cols-fixed');
  }
  function resetWidths(tbl) {
    colWidths.delete(tbl.dataset.colKey);
    for (const th of tbl.tHead.rows[0].cells) th.style.width = '';
    tbl.style.width = '';
    tbl.classList.remove('cols-fixed');
    say(_t('Larguras das colunas restauradas.'));
  }
  function resizable(root) {
    for (const tbl of root.querySelectorAll('table')) {
      const row = tbl.tHead && tbl.tHead.rows[0];
      // o navegador de arquivos tem larguras próprias (CSS), sem alças
      if (!row || tbl.dataset.colKey || tbl.closest('.fb-list')) continue;
      const key = tableKey(tbl);
      tbl.dataset.colKey = key;
      const ths = [...row.cells];
      const saved = colWidths.get(key);
      if (saved && saved.length === ths.length) applyWidths(tbl, saved);
      ths.forEach((th, i) => {
        const label = plainText(th) || `coluna ${i + 1}`;
        const grip = h('span', { class: 'col-rsz', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical',
          'aria-label': _t`Redimensionar a coluna ${label}`, title: _t('Arraste para mudar a largura · duplo clique restaura') });
        const current = () => (colWidths.get(key) || ths.map((x) => Math.round(x.getBoundingClientRect().width)));
        const set = (w) => {
          const widths = [...current()];
          widths[i] = Math.max(MIN_COL, Math.round(w));
          colWidths.set(key, widths);
          applyWidths(tbl, widths);
          grip.setAttribute('aria-valuenow', String(widths[i]));
        };
        grip.addEventListener('click', (e) => e.stopPropagation());
        grip.addEventListener('dblclick', (e) => { e.stopPropagation(); resetWidths(tbl); });
        grip.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault(); e.stopPropagation();
          set(current()[i] + (e.key === 'ArrowRight' ? 16 : -16));
        });
        grip.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault(); e.stopPropagation();
          const startX = e.clientX; const startW = current()[i];
          grip.setPointerCapture(e.pointerId);
          document.body.classList.add('col-resizing');
          const move = (ev) => set(startW + ev.clientX - startX);
          const up = () => {
            grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
            document.body.classList.remove('col-resizing');
          };
          grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
        });
        th.append(grip);
      });
    }
  }
  let enhancing = false;
  function enhance(root) {
    if (enhancing) return;
    enhancing = true;
    try {
      for (const el of root.querySelectorAll('.xp-src, table, pre.text')) {
        if (el.closest('.xp, details, .finding, dialog, .fb-list')) continue;
        const title = xpTitle(el);
        const nth = root.querySelectorAll(`.xp[data-xp-t="${CSS.escape(title)}"]`).length;
        const btn = h('button', { type: 'button', class: 'xp-btn', 'aria-expanded': 'false', title: _t('Ocupar a tela inteira para ver melhor (Esc fecha)') }, h('span', { class: 'xp-ico', 'aria-hidden': 'true', text: '⤢' }), h('span', { class: 'xp-lbl', text: _t('Expandir') }));
        const wrap = h('section', { class: `xp${el.matches('table') ? ' xp-table' : ''}${el.matches('.lock-layout') ? ' xp-graph' : ''}`, 'aria-label': title, 'data-xp-t': title, 'data-xp-key': `${S.view}|${title}|${nth}` });
        const body = h('div', { class: 'xp-body' });
        const prev = el.previousElementSibling; const next = el.nextElementSibling;
        el.replaceWith(wrap);
        const head = h('div', { class: 'xp-head' }, h('span', { class: 'xp-title', text: title }), h('span', { class: 'spacer' }), btn);
        wrap.append(head, body);
        if (prev && prev.matches('.pager')) head.after(prev);
        body.append(el);
        if (next && next.matches('.pager')) wrap.append(next);
        btn.addEventListener('click', () => { toggleXp(wrap); btn.focus(); });
        setXp(wrap, false);
        if (S.xpKey && S.xpKey === wrap.dataset.xpKey) toggleXp(wrap, true);
      }
      resizable(root);
    } finally { enhancing = false; }
    document.body.classList.toggle('xp-open', !!document.querySelector('.xp.full'));
  }
  document.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    const dr = $('#drawer');
    if (!dr.hidden && dr.contains(document.activeElement)) { ev.preventDefault(); closeDrawer(); return; }
    const full = document.querySelector('.xp.full');
    if (!full) return;
    ev.preventDefault();
    toggleXp(full, false);
    full.querySelector('.xp-btn').focus();
  });

  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
  function searchInput(value, update, aria, placeholder = '') {
    return h('input', { type: 'search', value: value || '', placeholder, 'aria-label': aria, 'data-focus-key': aria,
      oninput: (e) => { update(e.target.value); ++S.renderTok; rerender(); } });
  }
  function updateNavArrows() {
    const items = $('#navItems');
    $('#navPrev').disabled = items.scrollLeft <= 1;
    $('#navNext').disabled = items.scrollLeft + items.clientWidth >= items.scrollWidth - 1;
  }

  // ---------- state / navigation ----------
  async function loadState() {
    const st = await api('GET', `/api/state?instance=${encodeURIComponent(S.iid)}`);
    S.cases = st.cases; S.settings = st.settings; S.health = st.health; S.profiles = st.profiles;
    // The button starts hidden (index.html) and is hidden for good only when the server says there is no agent
    // session (standalone); a server that does not report it (older version) keeps the button.
    const ask = document.querySelector('#askAgent');
    if (ask) { ask.hidden = st.agent === false; if (ask.hidden) document.querySelector('#assistantPanel')?.setAttribute('hidden', ''); }
    const inst = st.instance;
    if (inst && inst.caseId && S.cases.some((c) => c.id === inst.caseId)) S.caseId = inst.caseId;
    else if (!S.caseId && S.cases.length) S.caseId = S.cases[0].id;
    renderCasePicker();
    // A focus saved from an earlier visit is not applied again on reload: only one the agent sent moments ago.
    if (inst && inst.focus) { S.focusAt = inst.focus.at || null; if (inst.focus.at && Date.now() - inst.focus.at < FOCUS_FRESH_MS) applyFocus(inst.focus, false); }
  }
  function renderCasePicker() {
    const sel = $('#caseSelect');
    sel.replaceChildren(...(S.cases.length ? S.cases.map((c) => h('option', { value: c.id, text: c.error ? _t`${c.id} (ilegível)` : c.title })) : [h('option', { value: '', text: _t('(nenhum caso)') })]));
    sel.value = S.caseId || '';
  }
  async function setCase(id) {
    assistant.interrupt();
    S.caseId = id || null; S.sel = null; S.focusFinding = null; S.thr.snapshotId = null; S.lk.snapshotId = null; S.flame.snapshotId = null;
    closeDrawer();
    if (id) await api('POST', '/api/instance', { instanceId: S.iid, caseId: id }).catch(() => {});
    await assistant.refresh();
    render();
  }
  function go(view) {
    assistant.interrupt(); S.view = view; S.sel = null; S.xpKey = null; S.resetScroll = true; closeDrawer();
    $('#main').setAttribute('aria-busy', 'true');
    render(); $('#main').focus({ preventScroll: true });
  }
  // Nomes Java (pacotes, classes, frames) não têm espaços: oferecemos pontos de quebra depois de . $ / ( , para que
  // quebrem entre segmentos, e não letra a letra. <wbr> não entra no texto copiado.
  const BREAK_AFTER = /([.$/(,])(?=[^\s.$/(,])/g;
  function softBreaks(root) {
    for (const el of root.querySelectorAll('.mono:not([data-wbr]), .card li:not([data-wbr])')) {
      el.dataset.wbr = '';
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const texts = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.length > 12 && /[.$/(,][^\s.$/(,]/.test(n.data)) texts.push(n);
      for (const t of texts) {
        const parts = t.data.split(BREAK_AFTER);
        const frag = document.createDocumentFragment();
        for (let i = 0; i < parts.length; i++) {
          frag.append(parts[i]);
          if (i % 2 === 1) frag.append(document.createElement('wbr'));
        }
        t.replaceWith(frag);
      }
    }
  }

  const FOCUS_FRESH_MS = 2 * 60 * 1000;
  function applyFocus(f, fromUser) {
    S.view = f.view || 'overview';
    S.focusFinding = f.findingId || null;
    const filt = typeof f.filter === 'string' ? f.filter : '';
    const kv = /^(\w+):(.*)$/.exec(filt);
    if (S.view === 'threads') { S.thr.snapshotId = f.snapshotId || null; S.thr.filter = kv ? { [kv[1]]: kv[2] } : filt ? { q: filt } : {}; S.thr.page = 1; S.thr.group = false; }
    if (S.view === 'locks') { S.lk.snapshotId = f.snapshotId || null; S.lk.filter = kv ? { [kv[1]]: kv[2] } : filt ? { q: filt } : {}; S.lk.page = 1; }
    if (S.view === 'matrix') S.mx.filter = kv ? { [kv[1]]: kv[2] } : filt ? { q: filt } : {};
    if (S.view === 'memory') { S.mem.filter = filt ? { q: filt } : {}; S.mem.page = 1; }
    if (S.view === 'flame') S.flame.snapshotId = f.snapshotId || null;
    S.sel = f.selection || null;
    closeDrawer();
    return render().then(async () => {
      if (S.view === 'threads' && S.sel) await openThread(S.sel);
      const el = S.sel && document.querySelector(`[data-key="${CSS.escape(S.sel)}"]`);
      if (el) el.scrollIntoView({ block: 'center' });
      if (!fromUser) say(_t('O agente abriu uma evidência no canvas.'));
    });
  }
  async function navigateGuide(step, isCurrent) {
    S.xpKey = null;
    if (step.view === 'locks') { S.lk.page = 1; S.lk.limit = 0; S.lk.hidden = []; }
    if (step.view === 'matrix') { S.mx.filter = {}; S.mx.hidden = []; S.mx.limit = 0; }
    if (step.view === 'findings') S.fd.status = '';
    await applyFocus({ view: step.view, filter: step.target === 'lock' ? `addr:${step.ref}` : step.filter, snapshotId: step.snapshotId }, true);
    if (!isCurrent()) return;
    if (step.target === 'thread' || step.target === 'frame') await openThread(step.ref, true);
    if (!isCurrent()) return;
    if (step.target === 'finding') await showFinding(step.ref);
    const el = resolveGuideTarget(step);
    if (step.expand && el) {
      const xp = el.closest('.xp');
      if (!xp) throw new Error(_t('Este alvo não tem painel expansível.'));
      toggleXp(xp, true);
    }
  }
  function resolveGuideTarget(step) {
    const key = CSS.escape(step.ref || '');
    if (step.target === 'view') return $('#main');
    if (step.target === 'panel') return $(`main .xp[data-xp-t="${key}"]`);
    if (step.target === 'control') return $(`main [aria-label="${key}"]`) || $(`#drawer [aria-label="${key}"]`);
    if (step.target === 'thread') return $('#drawer').hidden ? null : $('#drawer h2');
    if (step.target === 'frame') return $('#drawer').hidden ? null : $('#drawer .frames')?.children[step.frameIndex];
    if (step.target === 'lock') return $(`.node-m[data-key="${key}"]`) || $(`main tr[data-key="${key}"]`);
    if (step.target === 'finding') return $(`main [data-key="${key}"]`);
    if (step.target === 'matrix' && step.ref) return $(`.matrix [data-thread-id="${key}"]`);
    return $(`main [data-guide="${CSS.escape(step.target)}"]`);
  }

  function focusBox() {
    if (!S.focusFinding) return null;
    return h('div', { class: 'infobox' }, _t('Você está vendo a evidência do achado '), h('button', { type: 'button', class: 'link', onclick: () => { S.view = 'findings'; render(); }, text: S.focusFinding }), '. ',
      h('button', { type: 'button', class: 'link', onclick: () => { S.focusFinding = null; render(); api('POST', '/api/instance', { instanceId: S.iid, focus: null }).catch(() => {}); }, text: _t('Limpar foco') }));
  }

  async function render() {
    const tok = ++S.renderTok;
    for (const b of document.querySelectorAll('nav [data-view]')) b.setAttribute('aria-current', b.dataset.view === S.view ? 'page' : 'false');
    const main = $('#main');
    const views = { artifacts: vArtifacts, overview: vOverview, threads: vThreads, locks: vLocks, memory: vMemory, findings: vFindings, matrix: vMatrix, flame: vFlame, native: vNative, settings: vSettings };
    let nodes;
    try {
      if (!S.caseId && S.view !== 'settings') nodes = vNoCase();
      else {
        if (S.caseId) S.status = await api('GET', C('status'));
        nodes = await views[S.view]();
      }
    } catch (e) {
      nodes = [h('div', { class: 'errbox' }, h('b', { text: _t('Não foi possível carregar esta vista. ') }), e.message, e.status === 401 ? _t(' Recarregue a página do canvas.') : '')];
    }
    if (tok !== S.renderTok) return;
    const active = document.activeElement;
    const focus = main.contains(active) && active.dataset.focusKey
      ? { key: active.dataset.focusKey, start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection } : null;
    const scroll = [...main.querySelectorAll('.xp-body')].map((el) => ({ key: el.parentElement.dataset.xpKey, top: el.scrollTop, left: el.scrollLeft }));
    main.replaceChildren(...[nodes].flat(Infinity).filter((n) => n != null && n !== false));
    main.removeAttribute('aria-busy');
    if (S.resetScroll) { S.resetScroll = false; window.scrollTo(0, 0); }
    softBreaks(main);
    enhance(main);
    graphObserver.disconnect();
    for (const box of main.querySelectorAll('.graphbox')) if (graphLayouts.has(box)) { graphLayouts.get(box)(); graphObserver.observe(box); }
    for (const pos of scroll) {
      const el = main.querySelector(`.xp[data-xp-key="${CSS.escape(pos.key)}"] > .xp-body`);
      if (el) { el.scrollTop = pos.top; el.scrollLeft = pos.left; }
    }
    if (focus) {
      const el = main.querySelector(`[data-focus-key="${CSS.escape(focus.key)}"]`);
      if (el) { el.focus({ preventScroll: true }); el.setSelectionRange(focus.start, focus.end, focus.direction); }
    }
    updateNavArrows();
    assistant.afterRender();
    renderBanner();
  }
  const rerender = debounce(() => render(), 350);

  function vNoCase() {
    return [h('h2', { text: _t('Comece criando um caso') }),
      h('p', { class: 'lead', text: _t('Um caso agrupa os dumps de um mesmo problema (vários thread dumps, histogramas, heap dumps). Os dados ficam só nesta máquina, na pasta de dados da extensão.') }),
      h('button', { type: 'button', class: 'primary', onclick: newCase, text: _t('Novo caso') })];
  }

  async function newCase() {
    const title = await prompt(_t('Novo caso'), [['title', _t('Título do caso'), 'text', _t('ex.: lentidão no checkout em 03/12')], ['description', _t('Descrição (opcional)'), 'textarea', '']]);
    if (!title) return;
    try {
      const c = await api('POST', '/api/cases', { title: title.title, description: title.description || '' });
      S.cases = await api('GET', '/api/cases');
      S.view = 'artifacts';
      renderCasePicker();
      await setCase(c.id);
      $('#caseSelect').value = c.id;
    } catch (e) { say(e.message); alertBox(e.message); }
  }

  function prompt(title, fields) {
    return new Promise((resolve) => {
      const dlg = $('#dlg');
      $('#dlgTitle').textContent = _t(title);
      const inputs = {};
      $('#dlgBody').replaceChildren(...fields.map(([k, label, type, ph]) => {
        const el = type === 'textarea' ? h('textarea', { name: k, placeholder: ph && _t(ph) }) : h('input', { name: k, type, placeholder: ph && _t(ph), required: k === fields[0][0] });
        inputs[k] = el;
        return h('p', null, h('label', null, h('span', { text: _t(label) }), h('br'), el));
      }));
      $('#dlgOk').textContent = 'OK';
      dlg.onclose = () => { resolve(dlg.returnValue === 'ok' ? Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.value.trim()])) : null); };
      dlg.returnValue = '';
      dlg.showModal();
    });
  }
  function confirmDlg(title, body, okText, danger) {
    return new Promise((resolve) => {
      const dlg = $('#dlg');
      $('#dlgTitle').textContent = _t(title);
      $('#dlgBody').replaceChildren(...[body].flat(Infinity).filter((n) => n != null && n !== false));
      const ok = $('#dlgOk');
      ok.textContent = _t(okText); ok.className = danger ? 'danger' : 'primary';
      dlg.onclose = () => { ok.className = 'primary'; resolve(dlg.returnValue === 'ok'); };
      dlg.returnValue = '';
      dlg.showModal();
    });
  }
  // Aviso de erro no topo da vista: substitui o anterior (não empilha), pode ser fechado e rola até ficar visível.
  // Some também na próxima renderização da vista (ex.: depois de salvar com sucesso).
  function alertBox(msg) {
    const m = $('#main');
    for (const old of m.querySelectorAll(':scope > .errbox.alert-msg')) old.remove();
    const box = h('div', { class: 'errbox alert-msg', role: 'alert' },
      h('span', { class: 'alert-text', text: msg }),
      h('button', { type: 'button', class: 'iconbtn alert-close', 'aria-label': _t('Fechar aviso'), title: _t('Fechar aviso'), onclick: () => box.remove(), text: '✕' }));
    m.prepend(box);
    box.scrollIntoView({ block: 'nearest' });
  }

  // ---------- discard banner (preview by agent or user → human click with nonce) ----------
  function renderBanner() {
    const b = $('#banner');
    const p = S.status && S.status.pendingDiscards && S.status.pendingDiscards[0];
    if (!p) { b.hidden = true; b.replaceChildren(); return; }
    b.hidden = false;
    b.replaceChildren(
      h('b', { text: _t`Descarte pendente (${p.target.kind === 'case' ? _t('caso inteiro') : _t('artefato')}: ${p.target.label}) ` }), helpBtn('discard.preview'),
      h('p', null, _t`Solicitado por ${p.requestedBy}. Remove ${fmtN(p.fileCount)} arquivo(s) criados pelo produto, ${fmtB(p.totalBytes)}. `,
        p.originalsKept ? _t`${p.originalsKept} original(is) referenciado(s) por caminho não será(ão) tocado(s). ` : '',
        p.jobsToCancel.length ? _t`${p.jobsToCancel.length} análise(s) em andamento será(ão) cancelada(s).` : ''),
      h('details', null, h('summary', { text: _t('Ver arquivos') }), h('ul', { class: 'mono' }, p.sample.map((x) => h('li', { text: x })), p.fileCount > p.sample.length ? h('li', { text: _t`… e mais ${p.fileCount - p.sample.length}` }) : null)),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'danger', onclick: () => confirmDiscard(p), text: _t('Confirmar descarte') }),
        h('button', { type: 'button', onclick: async () => { await api('POST', C('discard/cancel'), { previewId: p.id }); render(); }, text: _t('Cancelar') })));
  }
  async function confirmDiscard(p) {
    try {
      const { nonce } = await api('GET', C(`nonce?purpose=discard&ref=${encodeURIComponent(p.id)}`));
      const r = await api('POST', C('discard/confirm'), { previewId: p.id, nonce });
      say(_t`Descartado: ${fmtN(r.files)} arquivos, ${fmtB(r.bytes)}.`);
      if (r.discarded === 'case') { S.cases = await api('GET', '/api/cases'); S.caseId = S.cases[0] ? S.cases[0].id : null; renderCasePicker(); }
      render();
    } catch (e) { alertBox(e.message); }
  }
  async function requestDiscard(artifactId) {
    try { await api('POST', C('discard/preview'), artifactId ? { artifactId } : {}); render(); window.scrollTo(0, 0); } catch (e) { alertBox(e.message); }
  }

  // ---------- 1. Artefatos ----------
  // ---------- arquivos do computador do usuário: ambiente, pastas permitidas e navegador ----------
  const OS_NAME = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
  const rtInfo = () => (S.settings && S.settings.runtime) || { os: 'linux', container: false, shares: [] };
  /** Exemplo de caminho no formato do computador do usuário (Windows quando ele usa Windows). */
  function hostExample(win, unix) {
    const r = rtInfo();
    return (r.hostOs || r.os) === 'win32' ? win : unix;
  }
  async function permitFolder(p) {
    try {
      S.settings = await api('PUT', '/api/settings', { allowedRoots: [...(S.settings ? S.settings.allowedRoots : []), p] });
      say(_t('Pasta permitida.'));
      return true;
    } catch (e) { alertBox(e.message); return false; }
  }
  /** "Onde o canvas está rodando": nativo ou contêiner, e quais pastas do computador ele enxerga. */
  function runtimeBox({ compact = false } = {}) {
    const r = rtInfo();
    const allowed = new Set((S.settings ? S.settings.roots : []).map((x) => x.display));
    if (!r.container) {
      return h('div', { class: 'runtime-box' },
        h('p', null, h('b', { text: _t`No próprio computador (${OS_NAME[r.os] || r.os}).` }), ' ', _t`Use os caminhos como aparecem no seu computador, por exemplo ${hostExample('C:\\dumps', '/var/dumps')}.`));
    }
    if (!r.shares.length) {
      return h('div', { class: 'runtime-box' },
        h('p', null, h('b', { text: _t('Num contêiner Docker (Linux).') }), ' ', _t('Nenhuma pasta do seu computador foi compartilhada com ele: envie os arquivos pela tela de Artefatos, ou peça ao agente para reiniciar o canvas compartilhando a pasta onde ficam os dumps.')));
    }
    return h('div', { class: 'runtime-box' },
      h('p', null, h('b', { text: _t('Num contêiner Docker (Linux).') }), ' ', _t('Ele enxerga só as pastas do seu computador que foram compartilhadas ao iniciá-lo:')),
      h('ul', { class: 'share-list' }, r.shares.map((s) => h('li', null,
        h('span', { class: 'mono', text: s.host }),
        compact ? null : h('span', { class: 'muted small', text: _t` (no contêiner: ${s.local})` }), ' ',
        allowed.has(s.host) ? h('span', { class: 'chip', text: _t('permitida') })
          : h('button', { type: 'button', onclick: async () => { if (await permitFolder(s.host)) { S.br.dir = null; render(); } }, text: _t('Permitir esta pasta') })))),
      compact ? null : h('p', { class: 'muted small', text: _t('Para usar outra pasta, peça ao agente para reiniciar o canvas compartilhando-a, ou envie os arquivos pela tela de Artefatos.') }));
  }
  S.br = { dir: null, sel: new Set() };
  /** Navegador das pastas permitidas: entra nas pastas, marca arquivos e anexa sem copiar. */
  async function fileBrowser() {
    const roots = S.settings ? S.settings.roots : [];
    const usable = roots.filter((r) => r.exists);
    if (!usable.length) {
      const r = rtInfo();
      const rootIn = h('input', { type: 'text', size: 40, placeholder: hostExample('C:\\dumps', '/var/dumps'), 'aria-label': _t('Pasta onde ficam os dumps'),
        onkeydown: async (e) => { if (e.key === 'Enter' && rootIn.value.trim() && await permitFolder(rootIn.value.trim())) render(); } });
      return [
        h('p', { text: _t('Primeiro, permita a pasta onde ficam os dumps. O canvas só lê arquivos dentro de pastas que você permitiu.') }),
        r.container ? runtimeBox({ compact: true }) : null,
        !r.container || r.shares.length ? h('div', { class: 'toolbar' }, field(_t('Pasta do seu computador'), 'set.roots', rootIn),
          h('button', { type: 'button', onclick: async () => { if (rootIn.value.trim() && await permitFolder(rootIn.value.trim())) render(); }, text: _t('Permitir pasta') })) : null,
      ];
    }
    if (!S.br.dir && usable.length === 1) S.br.dir = usable[0].path;
    let L = null;
    if (S.br.dir) {
      try { L = await api('GET', `/api/browse?dir=${encodeURIComponent(S.br.dir)}${S.caseId ? `&caseId=${encodeURIComponent(S.caseId)}` : ''}`); } catch { S.br.dir = null; }
    }
    const open = async (dir) => { S.br.dir = dir; S.br.sel.clear(); const box = $('#browserBox'); if (box) box.replaceChildren(...[await fileBrowser()].flat(Infinity).filter(Boolean)); };
    if (!L) {
      return h('ul', { class: 'fb-roots' }, usable.map((r) => h('li', null, h('button', { type: 'button', class: 'link fb-dir', onclick: () => open(r.path) }, h('span', { class: 'fb-ico fb-ico-dir', 'aria-hidden': 'true' }), h('span', { class: 'mono', text: r.display })))));
    }
    const sel = S.br.sel;
    // Arquivos que o canvas reconhece (mesma detecção do anexo) e que ainda não estão no caso podem ser marcados.
    const files = L.entries.filter((e) => !e.dir);
    const canPick = (e) => !e.inCase && !e.unsupported;
    const pickable = files.filter(canPick);
    const count = h('span', { class: 'muted small' });
    const attachBtn = h('button', { type: 'button', class: 'primary', disabled: true });
    const refresh = () => { attachBtn.disabled = !sel.size; attachBtn.textContent = sel.size ? _t`Anexar ${sel.size} arquivo(s)` : _t('Marque os arquivos para anexar'); count.textContent = files.length ? _t`${pickable.length} de ${files.length} arquivo(s) podem ser anexados` : _t('nenhum arquivo nesta pasta'); };
    attachBtn.onclick = async () => {
      const list = [...sel];
      let ok = 0; let dup = 0; const errs = [];
      attachBtn.disabled = true;
      for (const p of list) {
        say(_t`Anexando ${ok + dup + errs.length + 1} de ${list.length}…`);
        try { const a = await api('POST', C('artifacts'), { path: p }); if (a.duplicate) dup++; else ok++; } catch (e) { errs.push(e.message); }
      }
      sel.clear();
      say(_t`Anexados: ${ok}; já estavam no caso: ${dup}; com erro: ${errs.length}.`);
      await render();
      if (errs.length) alertBox(errs.join(' · '));
    };
    const crumbs = h('div', { class: 'fb-crumbs', role: 'navigation', 'aria-label': _t('Pasta atual') }, // <div>: o CSS do menu em telas estreitas vale para todo <nav>
     
      usable.length > 1 ? [h('button', { type: 'button', class: 'link', onclick: () => open(null), text: _t('Pastas permitidas') }), h('span', { class: 'muted', text: ' / ' })] : null,
      L.crumbs.map((c, i) => [i ? h('span', { class: 'muted', text: ' / ' }) : null,
        i === L.crumbs.length - 1 ? h('b', { class: 'mono', text: c.name }) : h('button', { type: 'button', class: 'link mono', onclick: () => open(c.path), text: c.name })]));
    const rows = L.entries.map((e) => {
      if (e.dir) {
        return h('tr', null, h('td', null), h('td', null, h('button', { type: 'button', class: 'link fb-dir', onclick: () => open(e.path) }, h('span', { class: 'fb-ico fb-ico-dir', 'aria-hidden': 'true' }), e.name)), h('td', { class: 'muted small', text: _t('pasta') }), h('td', { class: 'num muted', text: '—' }), h('td', { class: 'muted small', text: new Date(e.mtimeMs).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' }) }));
      }
      const already = !!e.inCase;
      const ok = canPick(e);
      const cb = h('input', { type: 'checkbox', 'aria-label': _t`Selecionar ${e.name}`, checked: ok && sel.has(e.path), disabled: !ok, onchange: (ev) => { if (ev.target.checked) sel.add(e.path); else sel.delete(e.path); refresh(); } });
      const typeCell = already ? h('span', { class: 'chip', text: _t('já está no caso') })
        : e.type ? h('span', { text: TYPE_LABEL[e.type] || e.type })
          : e.unsupported ? h('span', { class: 'muted', title: e.unsupported, text: _t('não é um artefato reconhecido') }) : h('span', { class: 'muted', text: '—' });
      return h('tr', { class: `fb-file${ok ? '' : ' fb-off'}`, onclick: (ev) => { if (ok && ev.target !== cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); } } },
        h('td', null, cb), h('td', null, h('span', { class: 'fb-ico fb-ico-file', 'aria-hidden': 'true' }), e.name), h('td', null, typeCell), h('td', { class: 'num', text: fmtB(e.size) }), h('td', { class: 'muted small', text: new Date(e.mtimeMs).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' }) }));
    });
    const tbl = h('div', { class: 'fb-list' }, h('table', { class: 'fb-table' },
      h('thead', null, h('tr', null, h('th', null, pickable.length ? h('input', { type: 'checkbox', 'aria-label': _t('Marcar todos os artefatos reconhecidos'), title: _t('Marcar todos os artefatos reconhecidos'), checked: pickable.every((f) => sel.has(f.path)),
        onchange: (ev) => { for (const f of pickable) { if (ev.target.checked) sel.add(f.path); else sel.delete(f.path); } for (const c of tbl.querySelectorAll('tbody input[type=checkbox]:not(:disabled)')) c.checked = ev.target.checked; refresh(); } }) : null),
        h('th', { text: _t('Nome') }), h('th', { text: _t('Tipo') }), h('th', { class: 'num', text: _t('Tamanho') }), h('th', { text: _t('Modificado') }))),
      h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: '5', class: 'muted', text: _t('Pasta vazia.') })))));
    refresh();
    return [crumbs, tbl, L.truncated ? h('p', { class: 'muted small', text: _t('Mostrando os primeiros 1 000 itens desta pasta.') }) : null,
      h('div', { class: 'row fb-actions' }, attachBtn, count, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'link', onclick: () => go('settings'), text: _t('Gerenciar pastas permitidas') }))];
  }

  /** Indicador no topo: onde o canvas está rodando (leva a Configurações). */
  function runtimeChip() {
    const r = rtInfo();
    const text = r.container ? _t('Contêiner Linux') : (OS_NAME[r.os] || r.os);
    const old = $('.top .runtime-chip'); if (old) old.remove();
    $('.top').append(h('button', { type: 'button', class: 'runtime-chip', title: _t('Onde o canvas está rodando (abre Configurações)'), onclick: () => go('settings') },
      h('span', { class: 'rt-dot', 'aria-hidden': 'true' }), text));
  }

  async function vArtifacts() {
    const st = S.status;
    const fileIn = h('input', { type: 'file', multiple: true, class: 'sr', id: 'fileIn', onchange: (e) => upload([...e.target.files]) });
    const drop = h('div', { class: 'drop', tabindex: '0', role: 'button', 'aria-label': _t('Anexar arquivos: solte aqui ou pressione Enter para escolher'),
      onclick: () => fileIn.click(), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } },
      ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'),
      ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); upload([...e.dataTransfer.files]); } },
    h('b', { text: _t('Solte os arquivos aqui ou clique para escolher') }), h('br'),
    _t('thread dumps (jstack, jcmd, kill -3), javacore, histogramas, GC log, NMT, heap dumps (.hprof, .phd) e relatórios .zip do Eclipse MAT. O tipo é detectado pelo conteúdo.'), fileIn);
    const pathIn = h('input', { type: 'text', placeholder: hostExample('C:\\dumps\\app\\heap.hprof', '/var/dumps/heap.hprof'), size: 60, 'aria-label': _t('Caminho do arquivo'),
      onkeydown: (e) => { if (e.key === 'Enter') addPath(); } });
    const addPath = async () => {
      if (!pathIn.value.trim()) return;
      try { say(_t('Anexando…')); const a = await api('POST', C('artifacts'), { path: pathIn.value.trim() }); say(a.duplicate ? _t('Este arquivo já estava no caso.') : _t`Anexado: ${a.label}`); pathIn.value = ''; render(); } catch (e) { alertBox(e.message); }
    };
    const uploadCard = h('section', { class: 'card src-card', 'aria-label': _t('Enviar arquivos') },
      h('h3', null, _t('Enviar arquivos'), helpBtn('art.upload')),
      h('p', { class: 'muted small', text: _t('O canvas guarda uma cópia na pasta do caso. Funciona em qualquer ambiente; para dumps muito grandes, prefira usar de uma pasta.') }),
      drop);
    const folderCard = h('section', { class: 'card src-card', 'aria-label': _t('Usar de uma pasta do seu computador') },
      h('h3', null, _t('Usar de uma pasta do seu computador'), helpBtn('art.path')),
      h('p', { class: 'muted small', text: _t('Sem copiar: o canvas lê cada arquivo onde ele está. Ideal para heap dumps grandes.') }),
      h('div', { id: 'browserBox' }, await fileBrowser()),
      h('details', { class: 'paste-path' }, h('summary', { text: _t('Colar um caminho') }),
        h('div', { class: 'toolbar' }, field(_t('Caminho do arquivo no seu computador'), 'art.pastePath', pathIn), h('button', { type: 'button', onclick: addPath, text: _t('Anexar') }))));
    const rows = st.artifacts;
    const tbl = rows.length ? table({
      caption: _t('Artefatos do caso'), rowKey: (a) => a.id, selected: S.sel,
      cols: [
        { k: 'label', label: _t('Artefato'), help: 'art.label', render: (a) => h('span', null, a.label, h('br'), h('span', { class: 'muted mono', text: a.id })) },
        { k: 'type', label: _t('Tipo detectado'), help: 'art.type', render: (a) => TYPE_LABEL[a.type] || a.type },
        { k: 'size', label: _t('Tamanho'), help: 'art.size', num: true, render: (a) => fmtB(a.size) },
        { k: 'source', label: _t('Origem'), help: 'art.source', render: (a) => (a.source === 'path' ? h('span', { class: 'mono', title: a.path, text: _t('caminho (original intocado)') }) : _t('cópia enviada')) },
        { k: 'status', label: _t('Triagem'), help: 'art.status', render: (a) => statusCell(a) },
        { k: 'deep', label: _t('Aprofundar (MAT)'), help: 'art.deep', render: (a) => deepCell(a) },
        { k: 'act', label: _t('Ações'), help: 'art.actions', render: (a) => h('div', { class: 'cell-actions' },
          ['hprof', 'phd'].includes(a.type) ? null : h('button', { type: 'button', onclick: () => analyze([a.id], 'triagem'), text: _t('Reprocessar') }),
          h('button', { type: 'button', onclick: () => requestDiscard(a.id), text: _t('Descartar') })) },
      ], rows,
    }) : h('p', { class: 'empty', text: _t('Nenhum artefato ainda.') });
    return [
      h('h2', null, _t('1 · Artefatos'), helpBtn('step.artifacts')),
      h('p', { class: 'lead', text: _t('Anexe os arquivos do problema. Formatos de texto passam pela triagem na hora; heap dumps precisam de "Aprofundar", usando o motor configurado, e podem levar minutos.') }),
      h('div', { class: 'src-cards' }, uploadCard, folderCard),
      h('h3', null, _t('Arquivos do caso'), helpBtn('art.table')), tbl,
      rows.length ? h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('overview'), text: _t('Próximo: Visão geral →') })) : null,
      h('div', { id: 'pfBox' }),
    ];
  }
  function statusCell(a) {
    if (['hprof', 'phd'].includes(a.type)) return h('span', { class: 'muted', text: _t('não se aplica') });
    if (a.status === 'error') return h('span', { class: 'lk-não-atribuível' }, h('b', { text: _t('erro: ') }), a.error ? a.error.message : '');
    return h('span', { text: { ready: _t('pronta'), pending: _t('processando…'), added: _t('anexado') }[a.status] || a.status });
  }
  function deepCell(a) {
    if (!['hprof', 'phd'].includes(a.type)) return h('span', { class: 'muted', text: _t('não precisa') });
    const d = a.deep;
    if (d && ['queued', 'running', 'cancel_requested'].includes(d.state)) {
      return h('div', null, h('span', { text: { queued: _t('na fila'), running: _t('executando'), cancel_requested: _t('cancelando…') }[d.state] }), d.progress && d.progress.phase ? h('div', { class: 'muted', text: d.progress.phase }) : null,
        d.state !== 'cancel_requested' ? h('button', { type: 'button', onclick: async () => { await api('POST', `/api/jobs/${encodeURIComponent(d.jobId)}/cancel`); render(); }, text: _t('Cancelar') }) : null);
    }
    const MODE = { rapido: _t('rápido'), completo: _t('completo') };
    // HPROF: "rápido" gera o que o canvas consulta; "completo" acrescenta os relatórios padrão do MAT (≈3x mais tempo).
    const modes = S.matMode || (S.matMode = {});
    const mode = modes[a.id] || (d && d.matMode) || 'rapido';
    const sameDone = d && d.state === 'done' && (a.type !== 'hprof' || (d.matMode || 'rapido') === mode);
    const lbl = sameDone ? _t('Refazer') : _t('Aprofundar');
    // Short option names keep the column narrow; the long description goes in the tooltip and in the help.
    const MODE_HINT = { rapido: _t('Rápido: o que o canvas consulta'), completo: _t('Completo: + relatórios padrão do MAT (≈3x)') };
    const sel = a.type === 'hprof' ? h('select', { 'aria-label': _t('Modo do MAT'), title: MODE_HINT[mode], onchange: (e) => { modes[a.id] = e.target.value; render(); } },
      h('option', { value: 'rapido', selected: mode === 'rapido', title: MODE_HINT.rapido, text: _t('Rápido') }),
      h('option', { value: 'completo', selected: mode === 'completo', title: MODE_HINT.completo, text: _t('Completo (≈3x)') })) : null;
    return h('div', { class: 'cell-stack' },
      d && d.state === 'done' ? h('div', { text: a.type === 'hprof' ? _t`concluído (${MODE[d.matMode || 'rapido']})` : _t('concluído') }) : null,
      d && d.state === 'failed' ? h('div', { class: 'lk-não-atribuível', text: _t`falhou: ${d.error ? d.error.message : ''}` }) : null,
      d && d.state === 'cancelled' ? h('div', { class: 'muted', text: _t('cancelado') }) : null,
      h('div', { class: 'cell-controls' },
        sel,
        h('button', { type: 'button', class: sameDone ? null : 'primary', onclick: () => analyze([a.id], 'aprofundar', sameDone, a.type === 'hprof' ? mode : undefined), text: lbl }),
        sel ? helpBtn('art.matMode') : null));
  }
  async function analyze(ids, level, force, matMode) {
    try {
      say(_t('Analisando…'));
      const r = await api('POST', C('analyze'), { artifactIds: ids, level, force: !!force, ...(matMode ? { matMode } : {}) });
      await render();
      const blocked = r.find((x) => x.status === 'blocked');
      if (blocked) showPreflight(blocked);
      else say(_t('Análise solicitada.'));
    } catch (e) { alertBox(e.message); }
  }
  function showPreflight(b) {
    const box = $('#pfBox');
    if (!box) return;
    const pf = b.preflight;
    box.replaceChildren(h('div', { class: 'errbox', role: 'alert' },
      h('h3', null, _t('A análise profunda não começou'), helpBtn('art.preflight')),
      h('p', { text: b.error.message }),
      b.error.code === 'engine_missing' ? h('p', { text: _t('O motor de heap (imagem Docker com Eclipse MAT 1.17) ainda não foi instalado nesta extensão. Veja o README, seção "Motor de heap". A triagem de texto continua disponível.') }) : null,
      pf ? table({ caption: _t('Preflight'), rows: pf.checks, cols: [
        { k: 'label', label: _t('Verificação'), help: 'pf.check' },
        { k: 'need', label: _t('Necessário'), help: 'pf.need', num: true, render: (c) => fmtB(c.need) },
        { k: 'have', label: _t('Disponível'), help: 'pf.have', num: true, render: (c) => (c.have == null ? _t('não medido') : fmtB(c.have)) },
        { k: 'ok', label: _t('Resultado'), help: 'pf.ok', render: (c) => (c.ok ? (c.advisory ? `ok — ${c.advisory}` : 'ok') : _t('insuficiente')) },
      ] }) : null,
      pf && pf.xmx ? h('p', null, lab(_t`Xmx do MAT: ${pf.xmx} (sugerido ${fmtB(pf.suggestedXmxBytes)})`, 'pf.xmx')) : null));
    box.scrollIntoView({ block: 'nearest' });
  }
  async function upload(files) {
    for (const f of files) {
      try {
        say(_t`Enviando ${f.name} (${fmtB(f.size)})…`);
        const a = await api('PUT', C(`upload?name=${encodeURIComponent(f.name)}`), undefined, f);
        say(_t`Anexado: ${a.label} (${TYPE_LABEL[a.type] || a.type})`);
      } catch (e) { alertBox(`${f.name}: ${e.message}`); }
    }
    render();
  }

  // ---------- 2. Visão geral ----------
  async function vOverview() {
    const o = await api('GET', C('overview'));
    const item = (x) => (typeof x === 'string' ? h('li', { text: x }) : h('li', null, x.text, ' ', h('button', { type: 'button', class: 'link', onclick: () => showFinding(x.findingId), text: _t('ver evidência') })));
    const card = (cls, title, key, list, empty) => h('section', { class: `card ${cls}`, 'aria-label': title }, h('h3', null, title, helpBtn(key)), list.length ? h('ul', null, list.map(item)) : h('p', { class: 'muted', text: empty }));
    const prof = o.profile;
    const profSel = select([['', _t`automático (sugestão: ${prof.suggestions[0] ? prof.suggestions[0].label : _t('genérico')})`], ...S.profiles.map((p) => [p.id, p.label + (p.validatedOn === 'synthetic' ? _t(' (validado só em sintético)') : '')])], prof.chosen || '',
      async (v) => { await api('POST', C('configure'), { profile: v || null }); render(); }, _t('Perfil de plataforma'));
    return [
      focusBox(),
      h('h2', null, _t('2 · Visão geral'), helpBtn('step.overview')),
      h('p', { class: 'lead', text: _t('O que os artefatos permitem afirmar, o que ainda está em aberto, o que eles não conseguem dizer e o próximo passo sugerido. Cada item leva à evidência.') }),
      h('div', { class: 'cards' },
        card('know', _t('O que sabemos'), 'ov.know', o.know, _t('Nada ainda: anexe artefatos.')),
        card('dont', _t('O que não sabemos'), 'ov.dontKnow', o.dontKnow, _t('Nenhuma hipótese aberta.')),
        card('cannot', _t('O que estes artefatos não dizem'), 'ov.cannot', o.cannot, _t('Nenhuma limitação registrada.')),
        card('next', _t('Próximo passo'), 'ov.next', o.next, '—')),
      h('h3', null, _t('Atalhos de investigação'), helpBtn('ov.shortcuts')),
      h('p', null,
        h('button', { type: 'button', class: 'shortcut', onclick: () => { S.thr.filter = { locks: 'waits' }; S.thr.sort = 'state'; S.thr.order = 'asc'; S.thr.group = false; go('threads'); }, text: _t('Travamento: quem espera lock') }),
        h('button', { type: 'button', class: 'shortcut', onclick: () => { S.thr.group = true; S.thr.filter = { hideIdle: true }; go('threads'); }, text: _t('Stacks repetidas') }),
        h('button', { type: 'button', class: 'shortcut', onclick: () => { S.mem.filter = { growing: true }; S.mem.sort = 'deltaBytes'; S.mem.order = 'desc'; go('memory'); }, text: _t('Crescimento de heap') }),
        h('span', { class: 'muted', text: _t(' Atalhos só aplicam filtros e ordem; a conclusão é sua.') })),
      h('h3', null, _t('Perfil de plataforma'), helpBtn('ov.profile')),
      h('div', { class: 'toolbar' }, field(_t('Perfil usado na classificação das threads'), 'ov.profileSelect', profSel)),
      prof.suggestions.length ? h('ul', null, prof.suggestions.slice(0, 3).map((p) => h('li', null, _t`${p.label} — pontuação ${p.score}${p.tie ? _t(' (empate)') : ''}: `, p.reasons.join('; ')))) : h('p', { class: 'muted', text: _t('Sem sugestão (nenhum nome de thread reconhecido).') }),
      h('h3', null, _t('Amostras de threads'), helpBtn('ov.samples')),
      o.samples.length ? table({ caption: _t('Amostras'), rows: o.samples, rowKey: (x) => x.id, onRow: (x) => { S.thr.snapshotId = x.id; go('threads'); }, cols: [
        { k: 'label', label: _t('Amostra'), help: 'smp.label' },
        { k: 'vm', label: _t('JVM'), help: 'smp.vm' },
        { k: 'time', label: _t('Momento'), help: 'smp.time', render: (x) => x.time || _t('não informado') },
        { k: 'threads', label: _t('Threads'), help: 'smp.threads', num: true, render: (x) => fmtN(x.threads) },
        { k: 'deadlocks', label: _t('Deadlocks declarados'), help: 'smp.deadlocks', num: true },
      ] }) : h('p', { class: 'muted', text: _t('Nenhuma amostra de threads.') }),
      h('h3', null, _t('Cobertura da análise'), helpBtn('ov.coverage')),
      o.coverage.length ? table({ caption: _t('Cobertura'), rows: o.coverage, cols: [
        { k: 'label', label: _t('Artefato'), help: 'cov.label' },
        { k: 'typeLabel', label: _t('Tipo'), help: 'cov.type' },
        { k: 'adapterStatus', label: _t('Suporte'), help: 'cov.adapter', render: (c) => ({ supported: _t('completo'), partial: _t('parcial'), unavailable: _t('indisponível') }[c.adapterStatus] || c.adapterStatus) },
        { k: 'status', label: _t('Estado'), help: 'cov.status', render: (c) => STATUS_PT[c.status] || c.status },
        { k: 'capabilities', label: _t('O que este artefato informa'), help: 'cov.caps', render: (c) => h('span', null, Object.entries(c.capabilities).map(([k, v]) => h('span', { class: 'chip', title: k, text: `${CAP_PT[k] || k}: ${{ supported: _t('sim'), partial: _t('parcial'), unavailable: _t('não') }[v] || v}` }))) },
        { k: 'warnings', label: _t('Avisos'), help: 'cov.warnings', render: (c) => c.warnings.map((w) => WARN_PT[w] || w).join('; ') || '—' },
      ] }) : null,
      h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('threads'), text: _t('Próximo: Threads →') })),
    ];
  }
  async function showFinding(id) { S.focusFinding = id; S.view = 'findings'; await render(); const el = document.querySelector(`[data-key="${CSS.escape(id)}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } }

  // ---------- samples selector ----------
  async function samples() { const o = await api('GET', C('overview')); return o.samples; }
  function sampleSelect(list, value, onchange) {
    return select(list.map((x) => [x.id, _t`${x.label}${x.time ? ' — ' + x.time : ''} (${x.threads} threads)`]), value, onchange, _t('Amostra'));
  }

  // ---------- 3. Threads ----------
  async function vThreads() {
    const smp = await samples();
    if (!smp.length) return [h('h2', null, _t('3 · Threads'), helpBtn('step.threads')), h('p', { class: 'empty', text: _t('Nenhuma amostra de threads: anexe um thread dump ou javacore.') })];
    const T = S.thr;
    const f = T.filter;
    const res = await api('POST', C('query'), { kind: T.group ? 'stacks' : 'threads', snapshotId: T.snapshotId || undefined, filter: { ...f, hideInternal: !f.showInternal }, sort: T.sort, order: T.order, page: T.page, pageSize: 100 });
    T.snapshotId = res.snapshotId;
    const upd = (patch) => { Object.assign(f, patch); T.page = 1; render(); };
    const q = searchInput(f.q, (v) => { f.q = v || undefined; T.page = 1; }, _t('Buscar'), _t('nome, pool ou trecho de stack'));
    const bar = h('div', { class: 'toolbar' },
      field(_t('Amostra'), 'thr.sample', sampleSelect(smp, T.snapshotId, (v) => { T.snapshotId = v; T.page = 1; render(); })),
      field(_t('Buscar (inclui frames)'), 'thr.search', q),
      field(_t('Estado'), 'thr.state', select([['', _t('todos')], ...STATES.map((x) => [x, x])], f.state, (v) => upd({ state: v || undefined }), _t('Estado'))),
      field(_t('Papel'), 'thr.role', select([['', _t('todos')], ...ROLES.map((x) => [x, x])], f.role, (v) => upd({ role: v || undefined }), _t('Papel'))),
      field(_t('Locks'), 'thr.locks', select([['', _t('todas')], ['waits', _t('esperando lock')], ['holds', _t('detendo lock')]], f.locks, (v) => upd({ locks: v || undefined }), _t('Locks'))),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!f.hideIdle, onchange: (e) => upd({ hideIdle: e.target.checked }) }), _t('ocultar ociosas'), helpBtn('thr.hideIdle')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!f.showInternal, onchange: (e) => upd({ showInternal: e.target.checked }) }), _t('mostrar internas da JVM'), helpBtn('thr.internal')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: T.group, onchange: (e) => { T.group = e.target.checked; T.page = 1; render(); } }), _t('agrupar por stack'), helpBtn('thr.group')),
      f.pool ? h('span', { class: 'chip' }, `pool: ${f.pool} `, h('button', { type: 'button', class: 'link', 'aria-label': _t('Remover filtro de pool'), onclick: () => upd({ pool: undefined }), text: '×' })) : null);
    let body;
    if (T.group) {
      body = res.rows.length ? res.rows.map((g, i) => h('details', { class: 'card', open: i < 3 },
        h('summary', null, h('b', { text: _t`${g.count} thread(s) ` }), stChip(g.state), ' ', h('span', { class: 'mono', text: g.frames[0] || _t('(sem frames)') })),
        h('ol', { class: 'frames mono' }, g.frames.map((x) => h('li', { text: x }))),
        h('p', null, _t('Threads: '), g.threads.map((t) => h('button', { type: 'button', class: 'link', onclick: () => openThread(t.id), text: t.name })).reduce((a, b) => (a.length ? [...a, ', ', b] : [b]), [])))) : h('p', { class: 'empty', text: _t('Nenhum grupo com estes filtros.') });
    } else {
      body = res.rows.length ? table({
        caption: 'Threads', rows: res.rows, rowKey: (r) => r.id, selected: S.sel, sort: T.sort, order: T.order,
        onSort: (k) => { T.order = T.sort === k && T.order === 'asc' ? 'desc' : 'asc'; T.sort = k; render(); },
        onRow: (r) => { S.sel = r.id; openThread(r.id); for (const tr of document.querySelectorAll('tr.sel')) tr.classList.remove('sel'); const tr = document.querySelector(`tr[data-key="${CSS.escape(r.id)}"]`); if (tr) tr.classList.add('sel'); },
        cols: [
          { k: 'name', label: _t('Thread'), help: 'th.name', sortable: true, render: (r) => h('span', null, r.name, r.homonyms > 1 ? h('span', { class: 'chip', title: _t('há threads com o mesmo nome'), text: _t`homônima ×${r.homonyms}` }) : null, r.virtual ? h('span', { class: 'chip', text: _t('virtual') }) : null) },
          { k: 'state', label: _t('Estado'), help: 'th.state', sortable: true, render: (r) => h('span', null, stChip(r.state), r.stateRaw ? h('span', { class: 'muted', text: ` (${r.stateRaw})` }) : null) },
          { k: 'role', label: _t('Papel'), help: 'th.role', sortable: true, render: (r) => h('span', { title: r.roleReason || '', text: r.role }) },
          { k: 'pool', label: _t('Pool'), help: 'th.pool', sortable: true, render: (r) => (r.pool ? xref(r.pool, _t('Mostrar só as threads deste pool'), () => upd({ pool: r.pool })) : '—') },
          { k: 'cpuMs', label: _t('CPU acumulada'), help: 'th.cpu', sortable: true, num: true, render: (r) => fmtMs(r.cpuMs) },
          { k: 'depth', label: _t('Profundidade'), help: 'th.depth', sortable: true, num: true },
          { k: 'holds', label: _t('Locks detidos'), help: 'th.holds', sortable: true, num: true },
          { k: 'waitsOn', label: _t('Espera por'), help: 'th.waitsOn', render: (r) => (r.waitsOn ? h('span', { class: 'mono' }, `${r.waitsOn.cls || '?'} `, lockLink(r.waitsOn.addr, `<${r.waitsOn.addr}>`, T.snapshotId)) : '') },
          { k: 'top', label: _t('Topo da stack (frame em execução)'), help: 'th.top', mono: true },
        ],
      }) : h('p', { class: 'empty', text: _t('Nenhuma thread com estes filtros.') });
    }
    return [focusBox(), h('h2', null, _t('3 · Threads'), helpBtn('step.threads')),
      h('p', { class: 'lead', text: _t('Filtre, ordene e busque nas stacks. Clique numa thread para ver frames, locks e como ela aparece nas outras amostras.') }),
      bar, pager(res, (p) => { T.page = p; render(); }), body,
      h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('locks'), text: _t('Próximo: Locks →') }))];
  }

  // ---------- drawer: detalhe da thread ----------
  let drawerRequest = 0;
  function closeDrawer() { ++drawerRequest; const d = $('#drawer'); d.hidden = true; d.replaceChildren(); assistant.afterRender(); }
  // ---------- links entre vistas ----------
  // Cada thread, lock, objeto e classe citado numa vista leva ao lugar onde ele é explicado em detalhe.
  // Os botões param a propagação para não disparar também o clique da linha da tabela.
  const xref = (text, title, go, mono) => h('button', { type: 'button', class: `link xref${mono ? ' mono' : ''}`, title, onclick: (e) => { e.stopPropagation(); go(); }, text });
  const LOCK_LINKS = new Set(['tenta_adquirir', 'liberou_em_wait', 'estacionada_em', 'possui_monitor', 'possui_sincronizador']);
  const HEAP_LINKS = new Set(['referencesFromFrame', 'dominates', 'hasPathToRoot']);
  function threadLink(name, id, snapshotId) {
    if (!name) return '—';
    return xref(name, _t('Abrir o detalhe desta thread'), () => (id ? openThread(id) : openThreadByName(name, snapshotId)));
  }
  async function openThreadByName(name, snapshotId) {
    try {
      const res = await api('POST', C('query'), { kind: 'threads', snapshotId: snapshotId || undefined, filter: { q: name, showInternal: true }, pageSize: 200 });
      const hit = res.rows.find((r) => r.name === name);
      if (hit) return openThread(hit.id);
      alertBox(_t`A thread "${name}" não aparece na amostra de threads ${res.snapshotLabel ? `"${res.snapshotLabel}"` : _t('mais recente')}. Threads do heap dump só se ligam às amostras pelo nome; escolha outra amostra na vista Threads.`);
    } catch (e) { alertBox(e.message); }
  }
  function lockLink(addr, text, snapshotId) {
    if (!addr) return text || '—';
    return xref(text || addr, _t('Ver este lock na vista Locks'), () => applyFocus({ view: 'locks', filter: `addr:${addr}`, snapshotId: snapshotId || S.lk.snapshotId, selection: addr }, true), true);
  }
  function classLink(cls) {
    return xref(cls, _t('Ver esta classe na tabela de classes (Memória)'), () => applyFocus({ view: 'memory', filter: cls, selection: cls }, true), true);
  }
  function objectLink(label) {
    const addr = (/(0x[0-9a-f]+)\s*$/i.exec(label || '') || [])[1];
    if (!addr) return h('span', { class: 'mono', text: label || '—' });
    return xref(label, _t('Ver este objeto no heap (Memória)'), () => { S.mem.heapQ = addr; S.mem.domPage = 1; S.mem.objPage = 1; applyFocus({ view: 'memory', selection: addr }, true); }, true);
  }
  // Destino de um elo conforme o tipo: lock → vista Locks; objeto do heap → Memória; resto fica como texto.
  function linkTarget(l, snapshotId) {
    if (LOCK_LINKS.has(l.type) || (!l.type && /^0x[0-9a-f]+$/i.test(l.to || ''))) return lockLink(l.to, null, snapshotId);
    if (HEAP_LINKS.has(l.type)) return objectLink(l.to);
    return h('span', { class: 'mono', text: l.to || '—' });
  }
  function evidenceRef(e) {
    if (e.kind === 'thread') return threadLink(e.ref, null, e.snapshotId);
    if (e.kind === 'monitor') { const [cls, addr] = String(e.ref).split(/@(?=0x)/); return addr ? [`${cls} `, lockLink(addr, `<${addr}>`, e.snapshotId)] : e.ref; }
    if (e.kind === 'histogram') return classLink(e.ref);
    if (e.kind === 'heap') return objectLink(e.ref);
    return e.ref;
  }
  function linkLine(l, { showFrom = true, showTo = true, snapshotId } = {}) {
    return h('div', { class: 'linkline' },
      showFrom && l.from ? [threadLink(l.from, null, snapshotId), ' — '] : null,
      h('span', { text: l.label || 'elo' }),
      showTo && l.to ? [' → ', linkTarget(l, snapshotId)] : null, ' ',
      h('span', { class: `badge lk-${String(l.state).replace(' ', '-')}`, title: l.reason || '', text: _t(l.state) }),
      l.frame ? h('div', { class: 'mono muted small', text: _t`frame: ${l.frame}` }) : null);
  }
  async function openThread(id, guided = false) {
    if (!guided) assistant.interrupt();
    S.sel = id;
    const request = ++drawerRequest;
    const d = $('#drawer');
    d.hidden = false;
    d.replaceChildren(h('p', { text: _t('Carregando…') }));
    let t;
    try { t = await api('GET', C(`thread?id=${encodeURIComponent(id)}`)); } catch (e) { if (request === drawerRequest) d.replaceChildren(h('button', { type: 'button', onclick: closeDrawer, text: _t('Fechar') }), h('div', { class: 'errbox', text: e.message })); return; }
    if (request !== drawerRequest) return;
    const frameList = h('ol', { class: 'frames mono', 'aria-label': _t('Frames') }, t.frames.map((f) => h('li', { class: f.native ? null : (/^(java|javax|jdk|sun|com\.sun|jakarta|org\.jboss|org\.apache|org\.springframework|io\.netty|com\.ibm)\./.test(f.cls || '') ? null : 'app') },
      f.text, f.locked.map((l) => h('span', { class: 'lockinfo' }, _t`↳ detém o monitor ${l.cls || '?'} `, lockLink(l.addr, `<${l.addr}>`, t.snapshotId))))));
    const revealBtn = h('button', { type: 'button', onclick: async () => {
      if (!await confirmDlg(_t('Revelar valores originais?'), [h('p', { text: _t('Mostra o nome e os frames sem mascaramento, só neste navegador. Nada é salvo nem enviado ao agente. O ato fica registrado no log do caso.') })], _t('Revelar'))) return;
      try {
        const { nonce } = await api('GET', C(`nonce?purpose=reveal&ref=${encodeURIComponent(id)}`));
        const r = await api('POST', C('reveal'), { threadId: id, nonce });
        d.querySelector('h2').textContent = r.name;
        frameList.replaceChildren(...r.frames.map((x) => h('li', { text: x })));
        revealBtn.disabled = true;
      } catch (e) { alertBox(e.message); }
    }, text: _t('Revelar valores') });
    d.replaceChildren(
      h('div', { class: 'row drawer-head' }, h('h2', { text: t.name, tabindex: '-1' }), h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'iconbtn', onclick: closeDrawer, 'aria-label': _t('Fechar detalhe (Esc)'), title: _t('Fechar (Esc)'), text: '✕' })),
      h('dl', { class: 'grid2' },
        h('dt', null, _t('Estado'), helpBtn('th.state')), h('dd', null, stChip(t.state), t.stateRaw ? ` (${t.stateRaw})` : ''),
        h('dt', null, _t('Papel'), helpBtn('th.role')), h('dd', { text: `${t.role} — ${t.roleReason || ''}` }),
        h('dt', null, _t('Pool'), helpBtn('th.pool')), h('dd', { text: t.pool || '—' }),
        h('dt', null, _t('CPU acumulada'), helpBtn('th.cpu')), h('dd', { text: fmtMs(t.cpuMs) }),
        h('dt', null, _t('Alocado desde o GC'), helpBtn('th.alloc')), h('dd', { text: t.allocBytesSinceGc == null ? _t('não informado') : fmtB(t.allocBytesSinceGc) }),
        h('dt', null, _t('Espera por'), helpBtn('th.waitsOn')), h('dd', { class: 'mono' }, (() => {
          const [pre, o] = t.waitingToLock ? ['monitor', t.waitingToLock] : t.parkedOn ? [_t('estacionada em'), t.parkedOn] : t.waitingOn ? [_t('wait() em'), t.waitingOn] : [];
          return o ? [`${pre} ${o.cls || '?'} `, lockLink(o.addr, `<${o.addr}>`, t.snapshotId)] : '—';
        })(),
          t.waitsOn && t.waitsOn.holderId ? h('div', null, _t('detido por '), h('button', { type: 'button', class: 'link', onclick: () => openThread(t.waitsOn.holderId), text: _t('abrir a thread detentora') })) : null),
        h('dt', null, _t('Sincronizadores detidos'), helpBtn('th.ownable')), h('dd', { class: 'mono' }, t.ownable.length ? t.ownable.map((o, i) => [i ? ', ' : '', `${o.cls || '?'} `, lockLink(o.addr, `<${o.addr}>`, t.snapshotId), o.inferred ? ' (inferido)' : '']) : '—')),
      h('h3', null, _t('Código envolvido (frames observados)'), helpBtn('th.frames')),
      h('p', { class: 'muted', text: _t('Em negrito: frames fora de pacotes de JDK/servidor/framework conhecidos — em geral o código da aplicação.') }),
      frameList, h('p', null, revealBtn, helpBtn('th.reveal')),
      h('h3', null, _t('Elos'), helpBtn('th.links')),
      t.links.length ? h('ul', null, t.links.map((l) => h('li', null, h('b', { text: l.label }), ' → ', linkTarget(l, t.snapshotId), ' ', h('span', { class: `badge lk-${String(l.state).replace(' ', '-')}`, text: _t(l.state) }), l.frame ? h('div', { class: 'mono muted', text: _t`frame: ${l.frame}` }) : null, l.reason ? h('div', { class: 'muted', text: l.reason }) : null))) : h('p', { class: 'muted', text: _t('Nenhum elo registrado para esta thread.') }),
      h('h3', null, _t('Nas outras amostras'), helpBtn('th.across')),
      table({ caption: _t('A mesma thread nas amostras'), rows: t.acrossSamples, onRow: (x) => x.threadId && openThread(x.threadId), rowKey: (x) => x.threadId, cols: [
        { k: 'label', label: _t('Amostra'), help: 'smp.label' },
        { k: 'state', label: _t('Estado'), help: 'th.state', render: (x) => (x.present ? stChip(x.state) : h('span', { class: 'muted', text: _t('ausente') })) },
        { k: 'cpuMs', label: _t('CPU'), help: 'th.cpu', num: true, render: (x) => fmtMs(x.cpuMs) },
        { k: 'top', label: _t('Topo'), help: 'th.top', mono: true },
      ] }));
    softBreaks(d); resizable(d);
    d.querySelector('h2').focus?.();
  }

  // ---------- 4. Locks ----------
  async function vLocks() {
    const smp = (await samples()).filter((x) => x.capabilities && x.capabilities.monitors !== 'unavailable');
    if (!smp.length) return [h('h2', null, _t('4 · Locks'), helpBtn('step.locks')), h('p', { class: 'empty', text: _t('Nenhuma amostra com informação de locks.') })];
    const L = S.lk;
    const [g, res] = await Promise.all([api('GET', C(`lockgraph?snapshotId=${encodeURIComponent(L.snapshotId || '')}`)), api('POST', C('query'), { kind: 'locks', snapshotId: L.snapshotId || undefined, filter: L.filter, page: L.page, pageSize: 100 })]);
    L.snapshotId = res.snapshotId;
    const setFilter = (key, value) => { L.filter[key] = value || undefined; L.page = 1; };
    const columnSearch = (key, title) => {
      const el = searchInput(L.filter[key], (v) => setFilter(key, v), _t`Filtrar ${_t(title)}`);
      el.className = 'column-filter';
      return el;
    };
    const columnSelect = (key, title, opts) => {
      const el = select([['', _t('todos')], ...opts], L.filter[key], (v) => { setFilter(key, v); render(); }, _t`Filtrar ${_t(title)}`);
      el.className = 'column-filter';
      return el;
    };
    const cyc = res.cycles.length ? h('div', { class: 'errbox' }, h('b', null, _t('Ciclos de espera'), helpBtn('lk.cycles')), h('ul', null, res.cycles.map((c) => h('li', null, h('span', { class: 'badge', text: c.declared ? _t('deadlock declarado pela JVM') : _t('ciclo inferido') }), ' ', c.threads.map((t, i) => [i ? ' → ' : '', threadLink(t.name, t.id)]), _t(' → (volta ao início)'))))): h('p', { class: 'muted' }, _t('Nenhum ciclo de espera nesta amostra.'), helpBtn('lk.cycles'));
    return [focusBox(), h('h2', null, _t('4 · Locks'), helpBtn('step.locks')),
      h('p', { class: 'lead', text: _t('Quem detém cada lock e quem espera por ele. No grafo, threads ficam à esquerda e locks à direita; clique numa thread para ver o código envolvido.') }),
      h('div', { class: 'toolbar' }, field(_t('Amostra'), 'thr.sample', sampleSelect(smp, L.snapshotId, (v) => { L.snapshotId = v; L.page = 1; render(); })),
        h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!L.filter.includeFree, onchange: (e) => { L.filter.includeFree = e.target.checked; L.page = 1; render(); } }), _t('incluir livres na tabela'))),
      cyc, lockGraph(g),
      h('h3', null, _t('Tabela de locks'), helpBtn('lk.table')),
      table({ caption: _t('Locks'), rows: res.rows, rowKey: (m) => m.addr, selected: S.sel, cols: [
        { k: 'cls', label: _t('Classe do lock'), help: 'lk.cls', mono: true, filter: columnSearch('cls', _t('classe do lock')) },
        { k: 'addr', label: _t('Endereço'), help: 'lk.addr', mono: true, filter: columnSearch('addr', _t('endereço do lock')) },
        { k: 'kind', label: _t('Tipo'), help: 'lk.kind', filter: columnSelect('kind', _t('tipo do lock'), [['monitor', 'monitor'], ['synchronizer', _t('sincronizador j.u.c')]]), render: (m) => (m.kind === 'monitor' ? _t('monitor (synchronized)') : _t('sincronizador j.u.c')) },
        { k: 'status', label: _t('Situação'), help: 'lk.status', filter: columnSelect('status', _t('situação do lock'), ['disputado', 'informação insuficiente', 'em wait()', 'detido', 'estacionadas sem detentora conhecida', 'livre'].map((v) => [v, v])), render: (m) => _t(m.status) },
        { k: 'holders', label: _t('Detentora'), help: 'lk.holders', filter: columnSearch('holders', 'detentora'), render: (m) => threadLinks(m.holders) },
        { k: 'waiters', label: _t('Tentando adquirir'), help: 'lk.waiters', filter: columnSearch('waiters', _t('tentando adquirir')), render: (m) => threadLinks(m.waiters) },
        { k: 'parked', label: _t('Estacionadas'), help: 'lk.parked', filter: columnSearch('parked', 'estacionadas'), render: (m) => threadLinks(m.parked) },
        { k: 'inWait', label: _t('Em wait()'), help: 'lk.inWait', filter: columnSearch('inWait', 'em wait()'), render: (m) => threadLinks(m.inWait) },
      ] }),
      !res.total ? h('p', { class: 'muted', text: _t('Nenhum lock corresponde aos filtros da tabela.') }) : null,
      pager(res, (p) => { L.page = p; render(); }),
      h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('memory'), text: _t('Próximo: Memória →') }))];
  }
  function threadLinks(list) {
    if (!list.length) return '—';
    const shown = list.slice(0, 8).map((t) => threadLink(t.name, t.id));
    return h('span', null, shown.reduce((a, b) => (a.length ? [...a, ', ', b] : [b]), []), list.length > 8 ? _t` e mais ${list.length - 8}` : '');
  }
  function lockGraph(g) {
    if (!g || !g.monitors.length) return h('p', { class: 'muted', text: _t('Nada para desenhar: nenhum lock com disputa ou detentora.') });
    const L = S.lk;
    const edges = g.edges.filter((e) => !L.hidden.includes(e.type));
    const tids = new Set(edges.map((e) => e.from)); const mids = new Set(edges.map((e) => e.to));
    const cycleIds = new Set(g.threads.filter((t) => t.inCycle).map((t) => t.id));
    const cycleLocks = new Set(g.edges.filter((e) => cycleIds.has(e.from)).map((e) => e.to));
    const candidates = g.monitors.filter((m) => mids.has(m.addr)).sort((a, b) => Number(cycleLocks.has(b.addr)) - Number(cycleLocks.has(a.addr)) || b.contended - a.contended);
    const mons = candidates.slice(0, L.limit || undefined);
    const monIds = new Set(mons.map((m) => m.addr));
    const connected = new Set(edges.filter((e) => monIds.has(e.to)).map((e) => e.from));
    const candidatesT = g.threads.filter((t) => tids.has(t.id) && connected.has(t.id)).sort((a, b) => Number(b.inCycle) - Number(a.inCycle));
    const threads = candidatesT.slice(0, L.limit || undefined);
    const rowH = 30; let W = 900; const tx = 24; const tw = 300; let mx = 546; const mw = 330;
    const H = Math.max(1, threads.length, mons.length) * rowH + 32;
    const ty = new Map(threads.map((t, i) => [t.id, 14 + i * rowH]));
    const my = new Map(mons.map((m, i) => [m.addr, 14 + i * rowH]));
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W * L.zoom, height: H * L.zoom, role: 'img', 'aria-label': _t`Grafo de locks: ${threads.length} threads e ${mons.length} locks` });
    svg.append(s('defs', {}, ...Object.entries(LINK_COLOR).map(([k, c]) => s('marker', { id: `ar-${k}`, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' }, s('path', { d: 'M0,0 L10,5 L0,10 z', style: `fill:${c}` })))));
    let shownEdges = 0; const paths = [];
    for (const e of edges) {
      if (!ty.has(e.from) || !my.has(e.to)) continue;
      shownEdges++;
      const y1 = ty.get(e.from) + 9; const y2 = my.get(e.to) + 9;
      const holds = e.type.startsWith('possui');
      const path = s('path', { class: 'edge', style: `stroke:${LINK_COLOR[e.type] || 'var(--muted)'}${e.type === 'possui_sincronizador' ? ';stroke-dasharray:5 3' : ''}`, 'marker-end': holds ? null : `url(#ar-${e.type})`, 'marker-start': holds ? `url(#ar-${e.type})` : null }, s('title', { text: `${e.label} (${e.state})` }));
      paths.push({ path, y1, y2 }); svg.append(path);
    }
    for (const t of threads) {
      const gEl = s('g', { class: `node-t${t.inCycle ? ' cycle' : ''}`, tabindex: '0', role: 'button', 'aria-label': _t`Thread ${t.name}, ${t.state}${t.inCycle ? _t(', em ciclo de espera') : ''}`, transform: `translate(${tx},${ty.get(t.id)})` },
        s('rect', { width: tw, height: 20, rx: 4 }), s('circle', { cx: 10, cy: 10, r: 5, style: `fill:${STATE_COLOR[t.state] || 'var(--st-other)'}` }), s('text', { x: 20, y: 14, text: t.name.length > 44 ? t.name.slice(0, 43) + '…' : t.name }), s('title', { text: `${t.name} — ${t.state}` }));
      gEl.dataset.threadId = t.id;
      gEl.addEventListener('click', () => openThread(t.id));
      gEl.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openThread(t.id); } });
      svg.append(gEl);
    }
    const lockNodes = [];
    for (const m of mons) {
      const lbl = `${(m.cls || '?').split('.').pop()} <${m.addr}>`;
      const node = s('g', { class: `node-m${S.sel === m.addr ? ' cycle' : ''}`, 'data-key': m.addr },
        s('rect', { width: mw, height: 20, rx: 10 }), s('text', { x: 10, y: 14, text: lbl.length > 50 ? lbl.slice(0, 49) + '…' : lbl }), s('title', { text: `${m.cls} <${m.addr}> — ${m.status}` }));
      lockNodes.push({ node, y: my.get(m.addr) }); svg.append(node);
    }
    const box = h('div', { class: 'graphbox' }, svg);
    const layout = () => {
      W = Math.max(900, (box.clientWidth - 40) / L.zoom);
      mx = W - mw - 24;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.setAttribute('width', W * L.zoom); svg.setAttribute('height', H * L.zoom);
      for (const { node, y } of lockNodes) node.setAttribute('transform', `translate(${mx},${y})`);
      for (const { path, y1, y2 } of paths) path.setAttribute('d', `M${tx + tw},${y1} C${tx + tw + (mx - tx - tw) / 2},${y1} ${mx - (mx - tx - tw) / 2},${y2} ${mx},${y2}`);
    };
    graphLayouts.set(box, layout);
    const legend = h('div', { class: 'legend' }, Object.entries(LINK_COLOR).map(([k, c]) => h('button', { type: 'button', 'aria-pressed': String(!L.hidden.includes(k)), onclick: () => { L.hidden = L.hidden.includes(k) ? L.hidden.filter((v) => v !== k) : [...L.hidden, k]; render(); } }, h('i', { style: `background:${c}` }), { tenta_adquirir: _t('tenta adquirir'), estacionada_em: _t('estacionada em'), liberou_em_wait: _t('liberou em wait()'), possui_monitor: _t('detém o monitor'), possui_sincronizador: _t('detém o sincronizador (tracejado)') }[k])), h('span', null, _t('Borda vermelha: thread em ciclo de espera')), helpBtn('lk.graph'));
    const info = h('p', { class: 'muted', role: 'status', text: _t`Exibindo ${threads.length}/${g.threads.length} threads, ${mons.length}/${g.monitors.length} locks e ${shownEdges}/${g.edges.length} conexões. ${g.edges.length - edges.length} conexões ocultas pela legenda; ${edges.length - shownEdges} fora do limite. Ciclos e locks disputados têm prioridade. Filtros da tabela não alteram o grafo.` });
    const controls = h('div', { class: 'graph-controls' }, h('div', { class: 'toolbar' },
      field(_t('Limite por tipo de nó'), 'lk.graph', select([[80, '80'], [200, '200'], [500, '500'], [0, _t('todos (pode ficar lento)')]], L.limit, (v) => { L.limit = Number(v); render(); }, _t('Limite de nós'))),
      ...zoomControls(L, layout)),
      legend, info);
    return h('div', { class: 'xp-src lock-layout', 'data-xp-title': _t('Grafo de locks'), 'data-guide': 'lock-graph' }, controls, box);
  }
  function zoomControls(state, update) {
    const label = h('output', { 'aria-label': _t('Zoom'), text: `${Math.round(state.zoom * 100)}%` });
    const change = (v) => { state.zoom = Math.max(0.3, Math.min(2, Math.round(v * 10) / 10)); label.textContent = `${Math.round(state.zoom * 100)}%`; update(); };
    return [h('button', { type: 'button', 'aria-label': _t('Diminuir zoom'), onclick: () => change(state.zoom - 0.1), text: '−' }), label,
      h('button', { type: 'button', 'aria-label': _t('Aumentar zoom'), onclick: () => change(state.zoom + 0.1), text: '+' }),
      h('button', { type: 'button', onclick: () => change(state === S.lk ? 0.8 : 1), text: _t('Restaurar zoom') })];
  }

  // ---------- 5. Memória ----------
  async function vMemory() {
    const M = S.mem;
    const [cls, heap, reps] = await Promise.all([api('POST', C('query'), { kind: 'classes', filter: M.filter, sort: M.sort, order: M.order, page: M.page, pageSize: 50 }), api('GET', C('heap')), api('GET', C('matreports'))]);
    const out = [focusBox(), h('h2', null, _t('5 · Memória'), helpBtn('step.memory')),
      h('p', { class: 'lead', text: _t('Quais classes ocupam mais memória, o que cresce entre amostras e — com heap dump analisado pelo MAT — quais objetos retêm memória e a partir de qual thread e frame eles são alcançados.') })];
    if (!cls.rows.length && !cls.total && !M.filter.q && !M.filter.package) out.push(h('p', { class: 'empty', text: cls.note || _t('Sem dados de memória: anexe histogramas ou um heap dump.') }));
    else {
      const upd = (p) => { Object.assign(M.filter, p); M.page = 1; render(); };
      const max = Math.max(1, ...cls.rows.map((r) => r.bytes || 0));
      out.push(h('h3', null, _t('Classes'), helpBtn('mem.classes')), h('p', { class: 'muted', text: _t`Fonte: ${cls.source}. Total raso: ${fmtB(cls.totalBytes)}.${cls.compare ? _t` Comparação entre ${cls.compare.samples.length} histogramas: variação total ${fmtB(cls.compare.deltaTotalBytes)}.` : ''}` }),
        h('div', { class: 'toolbar' },
          field(_t('Classe contém'), 'mem.q', searchInput(M.filter.q, (v) => { M.filter.q = v || undefined; M.page = 1; }, _t('Filtrar classe'))),
          field(_t('Pacote começa com'), 'mem.package', searchInput(M.filter.package, (v) => { M.filter.package = v || undefined; M.page = 1; }, _t('Pacote'), _t('com.empresa.'))),
          cls.compare ? h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!M.filter.growing, onchange: (e) => upd({ growing: e.target.checked || undefined }) }), _t('só as que crescem em todas as amostras'), helpBtn('mem.growing')) : null),
        table({ caption: _t('Classes'), rows: cls.rows, rowKey: (r) => r.cls, selected: S.sel, sort: M.sort, order: M.order,
          onSort: (k) => { M.order = M.sort === k && M.order === 'desc' ? 'asc' : 'desc'; M.sort = k; render(); },
          cols: [
            { k: 'cls', label: _t('Classe'), help: 'mem.cls', sortable: true, mono: true },
            { k: 'instances', label: _t('Instâncias'), help: 'mem.instances', sortable: true, num: true, render: (r) => fmtN(r.instances) },
            { k: 'bytes', label: _t('Bytes rasos'), help: 'mem.shallow', sortable: true, num: true, render: (r) => fmtB(r.bytes) },
            { k: 'bar', label: _t('Proporção'), help: 'mem.bar', render: (r) => h('div', { class: 'barcell' }, h('div', { class: 'bar', style: `width:${Math.max(1, Math.round(((r.bytes || 0) / max) * 100))}%` })) },
            { k: 'retained', label: _t('Retido (aprox.)'), help: 'mem.retained', sortable: true, num: true, render: (r) => (r.retained == null ? _t('n/d') : fmtB(r.retained)) },
            ...(cls.compare ? [
              { k: 'deltaBytes', label: _t('Δ bytes'), help: 'mem.delta', sortable: true, num: true, render: (r) => fmtB(r.deltaBytes) },
              { k: 'deltaInstances', label: _t('Δ instâncias'), help: 'mem.deltaInst', num: true, render: (r) => fmtN(r.deltaInstances) },
              { k: 'monotonic', label: _t('Cresce sempre'), help: 'mem.monotonic', render: (r) => (r.monotonic ? _t('sim') : _t('não')) }] : []),
          ] }),
        pager(cls, (p) => { M.page = p; render(); }));
    }
    if (heap) out.push(...await heapSection(heap));
    if (reps && reps.length) out.push(...matReportsSection(reps, heap));
    if (heap && heap.format !== 'phd') out.push(...await oqlSection());
    if (!heap) out.push(h('div', { class: 'infobox' }, h('b', { text: _t('Sem heap dump analisado. ') }), _t('Para ver retido, dominadores e a ligação "da memória ao código", anexe um .hprof e use '), h('button', { type: 'button', class: 'link', onclick: () => go('artifacts'), text: _t('Aprofundar') }), _t('. Sem isso, nenhum objeto é ligado a threads.'), helpBtn('mem.noHeap')));
    out.push(h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('findings'), text: _t('Próximo: Achados →') })));
    return out;
  }
  async function reloadBox(id, load, view) {
    const box = $(`#${id}`);
    if (!box) return;
    box.style.minHeight = `${box.offsetHeight}px`;
    box.setAttribute('aria-busy', 'true');
    try {
      const res = await load();
      const xp = box.querySelector('.xp-body');
      box.replaceChildren(...view(res));
      softBreaks(box); enhance(box);
      if (xp) { const nb = box.querySelector('.xp-body'); if (nb) nb.scrollTop = 0; }
    } catch (e) { box.replaceChildren(h('div', { class: 'errbox', text: e.message })); }
    finally { box.removeAttribute('aria-busy'); box.style.minHeight = ''; }
  }
  async function heapSection(hp) {
    const M = S.mem;
    const out = [h('h3', null, `Heap dump: ${hp.label}`, helpBtn('mem.heap')),
      h('dl', { class: 'grid2' },
        h('dt', null, _t('Heap usado'), helpBtn('mem.used')), h('dd', { text: fmtB(hp.summary.usedBytes) }),
        h('dt', null, _t('Objetos'), helpBtn('mem.objects')), h('dd', { text: fmtN(hp.summary.objects) }),
        h('dt', null, _t('Classes'), helpBtn('mem.classCount')), h('dd', { text: fmtN(hp.summary.classes) }),
        h('dt', null, _t('Motor'), helpBtn('mem.engine')), h('dd', { text: `${hp.engine} (${hp.format})${hp.durationMs ? _t` em ${fmtMs(hp.durationMs)}` : ''}` }))];
    for (const w of hp.warnings || []) out.push(h('div', { class: 'warnbox', text: w.text }));
    if (hp.limits && hp.limits.length) out.push(h('details', null, h('summary', null, _t('Limites desta análise'), helpBtn('mem.limits')), h('ul', null, hp.limits.map((l) => h('li', { text: l })))));
    if (hp.capabilities && hp.capabilities.retained === 'unavailable') return out;
    // Dominadores e objetos entram já carregados (a vista é trocada de uma vez, sem caixas "Carregando…" que
    // encolhem a página). Trocar de página recarrega só a tabela, mantendo a altura enquanto chega a resposta.
    const domQ = () => api('POST', C('query'), { kind: 'dominators', page: M.domPage, pageSize: 25, filter: M.heapQ ? { q: M.heapQ } : {} });
    const objQ = () => api('POST', C('query'), { kind: 'objects', page: M.objPage, pageSize: 50, filter: M.heapQ ? { q: M.heapQ } : {} });
    const domView = (dom) => [h('h3', null, _t('Maiores retentores (dominadores)'), helpBtn('mem.dominators')),
      table({ caption: _t('Dominadores'), rows: dom.rows, rowKey: (d) => d.address, selected: S.sel, cols: [
        { k: 'label', label: _t('Objeto'), help: 'dom.label', mono: true, render: (d) => (d.isClass ? h('span', null, d.label, h('span', { class: 'chip', text: _t('classe (campo estático)') })) : d.label) },
        { k: 'cls', label: _t('Classe'), help: 'mem.cls', render: (d) => (d.cls ? classLink(d.cls) : '—') },
        { k: 'retained', label: _t('Retido'), help: 'dom.retained', num: true, render: (d) => fmtB(d.retained) },
        { k: 'pct', label: _t('% do heap'), help: 'dom.pct', num: true, render: (d) => (d.pct == null ? '—' : d.pct.toFixed(1) + '%') },
        { k: 'thread', label: _t('Thread ligada'), help: 'dom.thread', render: (d) => (d.thread ? threadLink(d.thread) : d.isClass ? h('span', { class: 'muted', text: _t('não atribuível (estático)') }) : h('span', { class: 'muted', text: _t('não atribuível') })) },
        { k: 'links', label: _t('Elo'), help: 'dom.link', render: (d) => (d.links.length ? h('div', { class: 'linklist' }, d.links.map((l) => linkLine(l, { showTo: false }))) : '—') },
      ] }), pager(dom, (p) => { M.domPage = p; reloadBox('domBox', domQ, domView); }, _t('Paginação dos dominadores'))];
    const objView = (obj) => [h('h3', null, _t('Da memória ao código: objetos referenciados por frames'), helpBtn('mem.fromMemToCode')),
      h('p', { class: 'muted', text: _t('"retido por esta thread" só aparece quando o MAT prova que a thread domina o objeto. "referenciado por frame" indica que um frame da stack aponta para o objeto, sem provar que o libera sozinho.') }),
      obj.rows.length ? table({ caption: _t('Objetos por thread e frame'), rows: obj.rows, rowKey: (r) => `${r.address}|${r.thread}|${r.frameIndex}`, cols: [
        { k: 'thread', label: _t('Thread'), help: 'obj.thread', render: (r) => threadLink(r.thread) },
        { k: 'frame', label: _t('Frame (código envolvido)'), help: 'obj.frame', mono: true },
        { k: 'cls', label: _t('Classe do objeto'), help: 'obj.cls', render: (r) => (r.cls ? classLink(r.cls) : '—') },
        { k: 'address', label: _t('Endereço'), help: 'obj.addr', mono: true, render: (r) => r.address || '—' },
        { k: 'retained', label: _t('Retido'), help: 'obj.retained', num: true, render: (r) => fmtB(r.retained) },
        { k: 'link', label: _t('Elo'), help: 'obj.link', render: (r) => h('span', { class: 'badge lk-demonstrado', text: r.link }) },
        { k: 'sharedWith', label: _t('Outras threads apontam'), help: 'obj.shared', num: true, render: (r) => (r.sharedWith ? `+${r.sharedWith}` : '0') },
      ] }) : h('p', { class: 'muted', text: M.heapQ ? _t('Nenhum objeto local de thread corresponde à busca.') : _t('Nenhum objeto local de thread medido.') }),
      pager(obj, (p) => { M.objPage = p; reloadBox('objBox', objQ, objView); }, _t('Paginação dos objetos por thread'))];
    const [dom, obj] = await Promise.all([domQ(), objQ()]);
    const setQ = (v) => { M.heapQ = v || undefined; M.domPage = 1; M.objPage = 1; };
    out.push(h('div', { class: 'toolbar', 'data-guide': 'heap-search' },
      field(_t('Buscar no heap'), 'mem.heapQ', searchInput(M.heapQ, setQ, _t('Buscar no heap'), _t('0x… ou nome de classe'))),
      M.heapQ ? h('button', { type: 'button', onclick: () => { setQ(''); render(); }, text: _t('Limpar busca') }) : null));
    out.push(h('div', { id: 'domBox' }, domView(dom)), h('div', { id: 'objBox' }, objView(obj)));
    if (hp.suspects && hp.suspects.length) {
      out.push(h('h3', null, _t('Suspeitos de vazamento (MAT)'), helpBtn('mem.suspects')),
        ...hp.suspects.map((x) => h('details', { class: 'card' }, h('summary', { text: x.title }), h('pre', { class: 'text', text: x.description || '' }), x.path ? h('div', null, h('b', null, _t('Caminho mais curto até a raiz '), helpBtn('mem.path')), h('pre', { class: 'text', text: x.path })) : null, x.accumulated ? h('div', null, h('b', { text: _t('Objetos acumulados') }), h('pre', { class: 'text', text: x.accumulated })) : null)));
    }
    return out;
  }

  // Reports MAT already wrote (imported zip or "completo" mode), masked. Sections are grouped by report page; MAT's
  // tables are drawn as tables. Empty sections (MAT's group headings and the links of its index page) and repeated
  // ones are hidden. Sensitive sections (command line, system properties, String contents) stay closed and marked.
  function matBlock(b) {
    if (b.t === 'text') return h('div', { class: 'mat-text', text: b.text });
    const cols = b.num || [];
    return h('div', { class: 'mat-tbl' },
      h('table', null,
        b.head && b.head.length ? h('thead', null, h('tr', null, b.head.map((c, i) => h('th', { scope: 'col', class: cols[i] ? 'num' : null, text: c })))) : null,
        h('tbody', null, b.rows.map((r) => h('tr', { class: r.total ? 'totals' : null }, r.cells.map((c, i) => h('td', { class: `mat-cell${cols[i] ? ' num' : ''}`, text: c })))))),
      b.more ? h('p', { class: 'muted', text: _t`Mais ${b.more} linha(s) no relatório original.` }) : null);
  }
  function matSection(s, { showTitle = true } = {}) {
    const badges = [
      s.status ? h('span', { class: `badge b-${s.status === 'error' ? 'hipótese' : 'observação'}`, text: s.status === 'error' ? _t('alerta do MAT') : _t('aviso do MAT') }) : null,
      s.sensitive ? h('span', { class: 'badge', title: _t('Pode citar linha de comando, propriedades de sistema ou conteúdo de Strings (mascarado). Não é enviado ao agente.'), text: _t('sensível') }) : null,
      s.truncated ? h('span', { class: 'muted', text: _t(' (texto cortado)') }) : null];
    const body = s.blocks ? s.blocks.map(matBlock) : [h('div', { class: 'mat-text', text: s.text || '' })];
    if (s.sensitive) return h('details', { class: 'mat-sec' }, h('summary', null, s.title || _t('(sem título)'), ' ', badges), body);
    return h('div', { class: 'mat-sec' }, showTitle && s.title ? h('h4', null, s.title, ' ', badges) : (badges.some(Boolean) ? h('div', null, badges) : null), body);
  }
  // One MAT report, page by page, for reference (closed). Page bodies are built when opened: Top Components has
  // hundreds of pages. Empty and repeated sections are hidden.
  function matReportFull(r, many) {
    const kindHelp = { suspects: 'mem.matSuspects', overview: 'mem.matOverview', top_components: 'mem.matTopComponents' };
    const seen = new Set();
    let hidden = 0;
    const pages = new Map();
    for (const s of r.sections) {
      const has = s.blocks ? s.blocks.length > 0 : !!(s.text && s.text.trim());
      const key = `${s.title}\u0000${s.text}`;
      if (!has || seen.has(key)) { hidden++; continue; }
      seen.add(key);
      if (!pages.has(s.page)) pages.set(s.page, []);
      pages.get(s.page).push(s);
    }
    const firstTitle = new Map(r.sections.filter((s) => s.title).map((s) => [s.page, s.title]).reverse());
    const page = ([pg, secs]) => {
      const title = pg === 'index.html' ? r.title : ((r.pageTitles || {})[pg] || firstTitle.get(pg) || pg);
      const d = h('details', { class: 'card mat-page' }, h('summary', null, title, h('span', { class: 'muted', text: ` · ${_t`${secs.length} seção(ões)`}` })));
      let built = false;
      d.addEventListener('toggle', () => { if (d.open && !built) { built = true; d.append(...secs.map((s) => matSection(s, { showTitle: !(secs.length === 1 && s.title === title) }))); } });
      return d;
    };
    return h('details', { class: 'card', open: !many },
      h('summary', null, h('b', { text: r.kindLabel }), helpBtn(kindHelp[r.kind] || 'mem.matReports'), ` — ${r.label} · ${r.source === 'deep' ? _t('gerado ao aprofundar (modo completo)') : _t('importado')} · ${_t`${pages.size} página(s)`}${r.truncated ? _t(' (truncado)') : ''}`),
      [...pages].map(page),
      hidden ? h('p', { class: 'muted', text: _t`${hidden} seção(ões) sem conteúdo ou repetidas ocultadas (títulos de grupo e links do índice do MAT).` }) : null);
  }

  // What only MAT's Top Components measures: memory waste per component (class loader). Retained size, dominators,
  // classes and leak suspects are already above, so the reports themselves stay closed, for reference.
  function matWasteSection(r) {
    const w = r.waste;
    const ANALYSIS = {
      'Duplicate Strings': _t('Strings duplicadas'), 'Empty Collections': _t('Coleções vazias'),
      'Collection Fill Ratios': _t('Coleções pouco ocupadas'), 'Array Fill Ratios': _t('Arrays pouco ocupados'),
      'Zero-Length Arrays': _t('Arrays de tamanho zero'), 'Primitive Arrays with a Constant Value': _t('Arrays primitivos de valor constante'),
      'Soft Reference Statistics': _t('Referências soft'), 'Weak Reference Statistics': _t('Referências weak'),
      'Finalizer Statistics': _t('Objetos com finalize'), 'Map Collision Ratios': _t('Colisões em mapas'),
    };
    const an = (a) => ANALYSIS[a] || a;
    const short = (n) => n.replace(/^Module Class Loader for module /, '');
    const comp = (n) => h('span', { class: 'mono', title: n, text: short(n) });
    const byComp = new Map();
    for (const f of w.findings) byComp.set(f.component, [...(byComp.get(f.component) || []), f]);
    const max = Math.max(1, ...w.idle.map((x) => x.wastedBytes));
    const out = [];
    if (w.components.length) {
      out.push(h('h3', null, _t('Desperdício de memória por componente (MAT)'), helpBtn('mem.matWaste')),
        h('p', { class: 'muted', text: _t`Do relatório Top Components (${r.label}): o que o MAT mede além do que já está acima. Componente = class loader.` }),
        table({ caption: 'Componentes do MAT', rows: w.components, cols: [
          { k: 'name', label: _t('Componente'), render: (c) => comp(c.name) },
          { k: 'pct', label: _t('% do heap'), num: true, render: (c) => (c.pct == null ? null : `${c.pct}%`) },
          { k: 'objects', label: _t('Objetos'), num: true },
          { k: 'alerts', label: _t('Alertas do MAT'), help: 'mem.matComponents', render: (c) => { const fs = byComp.get(c.name) || []; return fs.length ? fs.map((f) => an(f.analysis)).join(' · ') : null; } },
        ] }));
    }
    if (w.idle.length) {
      out.push(h('h3', null, _t('Maior espaço ocioso em coleções e arrays (MAT)'), helpBtn('mem.matIdle')),
        table({ caption: 'Espaço ocioso', rows: w.idle, cols: [
          { k: 'cls', label: _t('Classe'), render: (x) => h('span', { class: 'mono', text: x.cls }) },
          { k: 'component', label: _t('Componente'), render: (x) => comp(x.component) },
          { k: 'analysis', label: _t('Análise'), render: (x) => an(x.analysis) },
          { k: 'objects', label: _t('Objetos'), num: true, render: (x) => (x.objects == null ? null : fmtN(x.objects)) },
          { k: 'wastedBytes', label: _t('Ocioso'), num: true, render: (x) => fmtB(x.wastedBytes) },
          { k: 'bar', label: _t('Proporção'), render: (x) => h('div', { class: 'barcell' }, h('div', { class: 'bar', style: `width:${Math.max(1, Math.round((x.wastedBytes / max) * 100))}%` })) },
        ] }),
        h('p', { class: 'muted', text: _t`${w.idle.length} maiores de ${w.idleTotal} medições. Uma coleção e o array interno dela (HashMap e HashMap$Node[]) aparecem em linhas separadas: não some as duas.` }));
    }
    if (w.findings.length) {
      out.push(h('details', { class: 'card' },
        h('summary', null, _t`Alertas do MAT (${w.findings.length})`, helpBtn('mem.matAlerts')),
        table({ caption: 'Alertas do MAT', rows: w.findings, cols: [
          { k: 'component', label: _t('Componente'), render: (f) => comp(f.component) },
          { k: 'analysis', label: _t('Análise'), render: (f) => an(f.analysis) },
          { k: 'text', label: _t('O que o MAT encontrou (texto do MAT)'), render: (f) => h('div', { class: 'mat-text', text: f.text }) },
        ] })));
    } else out.push(h('p', { class: 'muted', text: _t('O MAT não apontou desperdício acima de 1 MB em nenhum componente.') }));
    return out;
  }

  function matReportsSection(reps, heap) {
    const out = [];
    const tc = reps.find((r) => r.waste && r.source === 'deep') || reps.find((r) => r.waste);
    if (tc) out.push(...matWasteSection(tc));
    // Leak Suspects from an imported zip, when there is no deepened heap to show them above.
    if (!(heap && heap.suspects && heap.suspects.length)) {
      const ls = reps.find((r) => r.suspects && r.suspects.length);
      if (ls) {
        const secs = ls.sections.filter((s) => /^(Problem Suspect|Hint) \d+/i.test(s.title));
        out.push(h('h3', null, _t('Suspeitos apontados pelo MAT'), helpBtn('mem.matSuspects')), ...secs.map((s) => h('div', { class: 'card' }, matSection(s))));
      }
    }
    out.push(h('details', { class: 'card mat-full' },
      h('summary', null, _t`Relatórios completos do MAT (${reps.length})`, helpBtn('mem.matReports')),
      h('p', { class: 'muted', text: _t('Repetem em boa parte o heap, os dominadores, as classes e os suspeitos acima; ficam aqui para consulta.') }),
      reps.map((r) => matReportFull(r, reps.length > 1))));
    return out;
  }

  // OQL over the deepened HPROF (MAT indexes kept): runs as a queued job; the page re-renders on job events.
  async function oqlSection() {
    const M = S.mem;
    const list = await api('GET', C('oql'));
    if (M.oqlText == null) M.oqlText = list.examples[0].query;
    const cur = M.oqlJob ? await api('GET', `${C('oql')}?job=${encodeURIComponent(M.oqlJob)}&page=${M.oqlPage || 1}&pageSize=100`).catch(() => null) : null;
    const ta = h('textarea', { rows: 4, class: 'mono', style: 'width:100%', 'aria-label': _t('Consulta OQL'), spellcheck: 'false', oninput: (e) => { M.oqlText = e.target.value; } });
    ta.value = M.oqlText;
    const run = async () => {
      try {
        const r = await api('POST', C('oql'), { query: M.oqlText, force: !!M.oqlForce });
        M.oqlJob = r.jobId; M.oqlPage = 1;
        say(r.reused ? _t('Resultado já existente da mesma consulta.') : _t('Consulta OQL na fila.'));
        await render();
      } catch (e) { alertBox(e.message); }
    };
    const out = [h('h3', null, _t('Consulta OQL (MAT)'), helpBtn('mem.oql')),
      h('p', { class: 'muted', text: _t('Consulta os objetos do heap com a linguagem OQL do Eclipse MAT, sobre os índices da análise profunda (sem reindexar). Os valores aparecem mascarados; ao agente só vão números, endereços e nomes de classe.') }),
      h('div', { class: 'row' }, h('label', { class: 'inline' }, _t('Exemplos '),
        h('select', { 'aria-label': _t('Exemplos de OQL'), onchange: (e) => { const x = list.examples.find((y) => y.id === e.target.value); if (x) { M.oqlText = x.query; render(); } } },
          h('option', { value: '', text: _t('— escolha um exemplo —') }), list.examples.map((x) => h('option', { value: x.id, title: x.why, text: x.title }))), helpBtn('mem.oqlExamples'))),
      ta,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: run, text: _t('Executar consulta') }),
        h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!M.oqlForce, onchange: (e) => { M.oqlForce = e.target.checked; } }), _t('reexecutar mesmo com resultado guardado')))];
    if (list.queries.length) {
      out.push(h('details', { class: 'card', open: !cur }, h('summary', null, _t`Consultas deste caso (${list.queries.length})`),
        table({ rows: list.queries, rowKey: (r) => r.jobId, selected: M.oqlJob, onRow: (r) => { M.oqlJob = r.jobId; M.oqlPage = 1; M.oqlText = r.query; render(); }, cols: [
          { k: 'state', label: _t('Estado'), help: 'mem.oqlState', render: (r) => ({ queued: _t('na fila'), running: _t('executando'), done: _t('concluída'), failed: _t('falhou'), cancelled: _t('cancelada') }[r.state] || r.state) },
          { k: 'query', label: _t('Consulta'), help: 'mem.oql', mono: true },
          { k: 'createdAt', label: _t('Pedida em'), help: 'mem.oqlState', render: (r) => new Date(r.createdAt).toLocaleString() }] })));
    }
    if (cur) {
      out.push(h('h4', { text: _t('Resultado') }));
      if (cur.hints && cur.hints.length) out.push(h('ul', { class: 'muted' }, cur.hints.map((x) => h('li', { text: x }))));
      if (['queued', 'running', 'cancel_requested'].includes(cur.state)) out.push(h('p', { class: 'muted', text: (cur.progress && cur.progress.phase) || _t('na fila') }));
      else if (cur.state === 'failed') out.push(h('div', { class: 'errbox', text: cur.error ? cur.error.message : _t('falhou') }));
      else if (cur.columns && cur.columns.length) {
        out.push(h('p', { class: 'muted', text: _t`${cur.total} linha(s)${cur.truncated ? _t(' (guardadas só as primeiras 5000)') : ''}${cur.durationMs ? _t` em ${fmtMs(cur.durationMs)}` : ''}.` }),
          table({ rows: cur.rows, cols: cur.columns.map((c, i) => ({ k: String(i), label: c, help: 'mem.oqlResult', mono: true, render: (r) => r[i] })) }),
          pager(cur, (p) => { M.oqlPage = p; render(); }));
      } else out.push(h('p', { class: 'empty', text: cur.note || _t('A consulta não produziu tabela.') }), cur.mat && cur.mat.length ? h('pre', { class: 'text', text: cur.mat.join('\n') }) : null);
    }
    return out;
  }

  // ---------- 6. Achados ----------
  async function vFindings() {
    const res = await api('POST', C('query'), { kind: 'findings', filter: { status: S.fd.status || undefined, includeDiscarded: S.fd.status === 'descartado' }, pageSize: 500 });
    const card = (f) => h('article', { class: `finding${S.focusFinding === f.id ? ' hl' : ''}`, tabindex: '-1', 'data-key': f.id, 'aria-label': f.claim },
      h('div', { class: 'row' }, h('span', { class: `badge b-${f.status}`, text: _t(f.status) }), helpBtn('fd.status'), h('b', { text: f.claim }), h('span', { class: 'spacer' }), h('span', { class: 'muted', text: f.author })),
      h('dl', null,
        h('dt', null, _t('Elos'), helpBtn('fd.links')), h('dd', null, f.links.length ? f.links.map((l) => linkLine(l, { snapshotId: (f.focus && f.focus.snapshotId) || undefined })) : '—'),
        h('dt', null, _t('Evidências'), helpBtn('fd.evidence')), h('dd', null, f.evidence.map((e) => h('div', null, `${e.kind}: `, evidenceRef(e), e.note ? ` — ${e.note}` : ''))),
        h('dt', null, _t('Procurado e não encontrado'), helpBtn('fd.searched')), h('dd', { text: f.searchedNotFound.join('; ') || '—' }),
        h('dt', null, _t('O que mostraria que está errado'), helpBtn('fd.falsifier')), h('dd', { text: f.falsifier }),
        h('dt', null, _t('Limites'), helpBtn('fd.limits')), h('dd', { text: f.limits.join('; ') }),
        h('dt', null, _t('Próximo passo'), helpBtn('fd.next')), h('dd', { text: f.nextStep })),
      h('div', { class: 'row' },
        f.focus ? h('button', { type: 'button', class: 'primary', onclick: () => applyFocus({ ...f.focus, findingId: f.id }, true), text: _t('Ver evidência') }) : null,
        h('span', { class: 'muted', text: _t('Revisar:') }),
        ['confirmado', 'hipótese', 'descartado'].filter((x) => x !== f.status).map((x) => h('button', { type: 'button', onclick: async () => {
          try { await api('POST', C(`findings/${encodeURIComponent(f.id)}/review`), { status: x }); render(); } catch (e) { alertBox(e.message); }
        }, text: { confirmado: _t('Confirmar'), 'hipótese': _t('Voltar a hipótese'), descartado: _t('Descartar') }[x] })), helpBtn('fd.review')));
    return [focusBox(), h('h2', null, _t('6 · Achados'), helpBtn('step.findings')),
      h('p', { class: 'lead', text: _t('Afirmações com evidência, criadas pelas regras do produto, pelo agente ou por você. Toda afirmação diz o que foi procurado e não achado, o que a refutaria e seus limites.') }),
      h('div', { class: 'toolbar' }, field(_t('Situação'), 'fd.statusFilter', select([['', _t('ativos')], ['observação', 'observação'], ['hipótese', 'hipótese'], ['confirmado', 'confirmado'], ['descartado', 'descartado']], S.fd.status, (v) => { S.fd.status = v; render(); }, _t('Situação'))),
        h('button', { type: 'button', onclick: addFindingForm, text: _t('Registrar achado') }),
        h('button', { type: 'button', onclick: exportEv, text: _t('Exportar pacote de evidências') }), helpBtn('fd.export')),
      res.rows.length ? res.rows.map(card) : h('p', { class: 'empty', text: _t('Nenhum achado com este filtro.') })];
  }
  async function addFindingForm() {
    const r = await prompt(_t('Registrar achado'), [['claim', _t('Afirmação (o que foi observado)'), 'text', ''], ['status', _t('Situação: observação | hipótese'), 'text', 'hipótese'], ['ref', _t('Evidência (ex.: nome da thread, classe, endereço do lock)'), 'text', ''], ['searched', _t('Procurado e não encontrado (separe por ;)'), 'text', ''], ['falsifier', _t('O que mostraria que está errado'), 'text', ''], ['limits', _t('Limites (separe por ;)'), 'text', ''], ['nextStep', _t('Próximo passo'), 'text', '']]);
    if (!r) return;
    const split = (v) => (v ? v.split(';').map((x) => x.trim()).filter(Boolean) : []);
    try {
      await api('POST', C('findings'), { claim: r.claim, status: ({ [_t('observação')]: 'observação', [_t('hipótese')]: 'hipótese' })[r.status] || r.status || 'hipótese', links: [], evidence: [{ kind: 'artifact', ref: r.ref || 'caso' }], searchedNotFound: split(r.searched), falsifier: r.falsifier, limits: split(r.limits), nextStep: r.nextStep });
      render();
    } catch (e) { alertBox(e.message); }
  }
  async function exportEv() {
    try { const r = await api('POST', C('export')); await confirmDlg(_t('Pacote de evidências gerado'), [h('p', { text: _t('Arquivos (valores mascarados):') }), h('p', { class: 'mono', text: r.markdownPath }), h('p', { class: 'mono', text: r.jsonPath }), h('pre', { class: 'text', text: r.markdown })], 'OK'); } catch (e) { alertBox(e.message); }
  }

  // ---------- Matriz ----------
  async function vMatrix() {
    const mx = await api('GET', C('matrix'));
    const M = S.mx; const f = M.filter;
    const head = [h('h2', null, _t('Matriz thread × amostra'), helpBtn('step.matrix')), h('p', { class: 'lead', text: _t('Cada linha é uma thread, cada coluna uma amostra no tempo. A cor é o estado; o texto ao passar o mouse mostra o topo da stack. Linhas com a mesma cor e o mesmo topo em todas as colunas indicam stack repetida.') })];
    if (!mx.columns.length) return [...head, h('p', { class: 'empty', text: _t('Precisa de ao menos uma amostra de threads.') })];
    const states = [...new Set(mx.rows.flatMap((r) => r.cells.filter(Boolean).map((c) => c.state)))].sort();
    const q = (f.q || '').toLowerCase();
    const filtered = mx.rows.filter((r) => (!q || [r.name, r.pool || '', ...(r.frames || r.cells.filter(Boolean).map((c) => c.top || ''))].join('\n').toLowerCase().includes(q))
      && (!f.pool || (r.pool || '').toLowerCase().includes(f.pool.toLowerCase()))
      && (!f.same || (f.same === 'same' ? r.repeated : f.same === 'same-any' ? r.sameStack : !r.sameStack))
      && r.cells.some((c) => c && !M.hidden.includes(c.state)));
    const rows = filtered.slice(0, M.limit || undefined);
    const legend = h('div', { class: 'legend' }, states.map((k) => h('button', { type: 'button', 'aria-pressed': String(!M.hidden.includes(k)), onclick: () => { M.hidden = M.hidden.includes(k) ? M.hidden.filter((v) => v !== k) : [...M.hidden, k]; render(); } }, h('i', { style: `background:${STATE_COLOR[k] || 'var(--st-other)'};height:10px` }), k)), h('span', { text: _t('vazio: ausente na amostra; células esmaecidas: estado desativado') }));
    const tbl = h('table', { class: 'matrix' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, _t('Thread'), helpBtn('mx.thread')), mx.columns.map((x) => h('th', { scope: 'col', title: x.label }, x.time || x.label, helpBtn('mx.sample'))), h('th', { scope: 'col' }, _t('Mesma stack'), helpBtn('mx.same')))),
      h('tbody', null, rows.map((r) => h('tr', { class: S.sel === r.key ? 'sel' : null, 'data-key': r.key }, h('th', { scope: 'row', class: 'mono', style: 'position:static' }, r.name),
        r.cells.map((c) => h('td', null, c ? h('button', { type: 'button', class: 'cell', 'data-thread-id': c.threadId, 'aria-label': `${r.name}: ${c.state}; ${c.top || ''}`, title: _t`${c.state}\n${c.top || ''}${c.cpuMs != null ? `\nCPU ${fmtMs(c.cpuMs)}` : ''}`, style: `background:${STATE_COLOR[c.state] || 'var(--st-other)'};opacity:${M.hidden.includes(c.state) ? 0.2 : 1}`, onclick: () => openThread(c.threadId) }) : h('span', { class: 'cell', 'aria-label': _t('ausente') }))),
        r.repeated ? h('td', { class: 'mx-same', text: _t('sim') }) : h('td', { class: 'muted', title: r.sameStack ? _t('Mesma stack, mas a thread é interna ou está ociosa em alguma amostra') : null, text: r.sameStack ? _t('sim (ociosa/interna)') : '' })))));
    tbl.style.zoom = M.zoom;
    const controls = h('div', { class: 'matrix-controls' }, h('div', { class: 'toolbar' },
      field(_t('Buscar thread ou frame'), 'thr.search', searchInput(f.q, (v) => { f.q = v; }, _t('Buscar na matriz'))),
      field(_t('Pool contém'), 'th.pool', searchInput(f.pool, (v) => { f.pool = v; }, _t('Filtrar pool na matriz'))),
      field(_t('Mesma stack'), 'mx.same', select([['', _t('todas')], ['same', _t('sim, em atividade')], ['same-any', _t('sim, incluindo ociosas e internas')], ['different', _t('não')]], f.same, (v) => { f.same = v; render(); }, _t('Filtrar mesma stack'))),
      field(_t('Limite de threads'), 'step.matrix', select([[100, '100'], [400, '400'], [1000, '1000'], [0, _t('todas (pode ficar lento)')]], M.limit, (v) => { M.limit = Number(v); render(); }, _t('Limite de threads na matriz'))),
      ...zoomControls(M, () => { tbl.style.zoom = M.zoom; })), legend,
      h('p', { class: 'muted', role: 'status', text: _t`Exibindo ${rows.length} de ${filtered.length} threads após os filtros (${mx.total} no caso). ${filtered.length - rows.length} fora do limite. Threads internas e ociosas por último.` }));
    return [focusBox(), ...head, h('div', { class: 'xp-src', 'data-xp-title': _t('Matriz thread × amostra'), 'data-guide': 'matrix' }, controls, tbl)];
  }

  // ---------- Flame graph ----------
  async function vFlame() {
    const smp = await samples();
    const F = S.flame;
    const head = [h('h2', null, _t('Flame graph'), helpBtn('step.flame')), h('p', { class: 'lead', text: _t('Agrega as stacks de todas as threads da amostra. Largura = número de threads passando por aquele frame. Top-down parte da base da stack (quem chamou); bottom-up parte do frame em execução.') })];
    if (!smp.length) return [...head, h('p', { class: 'empty', text: _t('Precisa de uma amostra de threads.') })];
    const fl = await api('GET', C(`flame?snapshotId=${encodeURIComponent(F.snapshotId || '')}&mode=${F.mode}&includeIdle=${F.includeIdle ? '1' : '0'}`));
    F.snapshotId = fl.snapshotId;
    const bar = h('div', { class: 'toolbar' }, field(_t('Amostra'), 'thr.sample', sampleSelect(smp, F.snapshotId, (v) => { F.snapshotId = v; F.zoom = null; render(); })),
      field(_t('Direção'), 'fl.mode', select([['top-down', _t('top-down (chamadores → chamados)')], ['bottom-up', _t('bottom-up (frame em execução primeiro)')]], F.mode, (v) => { F.mode = v; F.zoom = null; render(); }, _t('Direção'))),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: F.includeIdle, onchange: (e) => { F.includeIdle = e.target.checked; F.zoom = null; render(); } }), _t('incluir ociosas'), helpBtn('thr.hideIdle')),
      field(_t('Largura do gráfico'), 'step.flame', select([[1000, '1000 px'], [1600, '1600 px'], [2400, '2400 px'], [4000, '4000 px']], F.width, (v) => { F.width = Number(v); render(); }, _t('Largura do flame graph'))),
      h('button', { type: 'button', disabled: !F.zoom, onclick: () => { F.zoom = F.zoom.length > 1 ? F.zoom.slice(0, -1) : null; render(); }, text: _t('← Pilha pai') }),
      h('button', { type: 'button', disabled: !F.zoom, onclick: () => { F.zoom = null; render(); }, text: _t('Resetar gráfico') }));
    let root = fl.tree;
    if (!root.value) return [...head, bar, h('p', { class: 'empty', text: _t('Nenhuma thread com frames nesta amostra (ociosas ocultas: marque "incluir ociosas").') })];
    if (F.zoom) { let n = root; for (const name of F.zoom) { n = n.children.find((c) => c.name === name); if (!n) break; } if (n) root = n; else F.zoom = null; }
    const W = F.width; const rowH = 18; let maxD = 0;
    const rects = [];
    const walk = (n, x, w, d, pathArr) => {
      if (w < 1.5) return;
      maxD = Math.max(maxD, d);
      rects.push({ n, x, w, d, path: pathArr });
      let cx = x;
      for (const c of n.children) { const cw = (c.value / n.value) * w; walk(c, cx, cw, d + 1, [...pathArr, c.name]); cx += cw; }
    };
    walk(root, 0, W, 0, F.zoom || []);
    const svg = s('svg', { class: 'flame', viewBox: `0 0 ${W} ${(maxD + 1) * rowH}`, width: W, height: (maxD + 1) * rowH, role: 'img', 'aria-label': _t('Flame graph') });
    for (const r of rects) {
      const fam = /^(java|jdk|sun|javax)\./.test(r.n.name) ? FLAME.jdk : /^(org|io|com\.ibm)\./.test(r.n.name) ? FLAME.lib : FLAME.app;
      const g = s('g', { tabindex: '0', role: 'button', 'aria-label': _t`${r.n.name}: ${r.n.value} threads`, transform: `translate(${r.x},${r.d * rowH})` },
        s('rect', { width: Math.max(0, r.w - 0.5), height: rowH - 1, style: `fill:hsl(${fam.h} ${fam.s}% ${fam.l + (r.d % 4) * 4}%)` }),
        r.w > 40 ? s('text', { x: 3, y: 13, style: 'fill:#111', text: r.n.name.slice(0, Math.floor(r.w / 6.5)) }) : null,
        s('title', { text: _t`${r.n.name}\n${r.n.value} thread(s)` }));
      const zoom = () => { if (r.d > 0) { F.zoom = r.path; render(); } };
      g.addEventListener('click', zoom);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zoom(); } });
      svg.append(g);
    }
    const crumbs = h('div', { class: 'row', 'aria-label': _t('Caminho da pilha') }, h('button', { type: 'button', onclick: () => { F.zoom = null; render(); }, text: _t('Todas as threads') }),
      (F.zoom || []).map((name, i) => h('button', { type: 'button', class: 'link mono', onclick: () => { F.zoom = F.zoom.slice(0, i + 1); render(); }, text: `› ${name}` })),
      F.zoom && F.zoom.length ? h('button', { type: 'button', title: _t('Abrir a vista Threads filtrada pelas threads que passam por este frame'),
        onclick: () => { const fr = F.zoom[F.zoom.length - 1]; S.thr.filter = { q: fr, showInternal: true }; S.thr.snapshotId = F.snapshotId; S.thr.page = 1; S.thr.group = false; go('threads'); }, text: _t('Ver threads neste frame →') }) : null);
    return [...head, h('div', { class: 'xp-src', 'data-xp-title': _t('Flame graph'), 'data-guide': 'flame' }, bar, crumbs, h('div', { class: 'legend' }, [['jdk', 'JDK'], ['lib', _t('bibliotecas / servidor')], ['app', _t('demais (em geral, aplicação)')]].map(([k, t]) => h('span', null, h('i', { class: 'swatch', style: `background:hsl(${FLAME[k].h} ${FLAME[k].s}% ${FLAME[k].l + 4}%)` }), t)), helpBtn('fl.colors')),
      h('div', { class: 'flamebox' }, svg))];
  }

  // ---------- Heap vs. nativo ----------
  async function vNative() {
    const n = await api('GET', C('native'));
    const out = [focusBox(), h('h2', null, _t('Heap vs. nativo'), helpBtn('step.native')), h('p', { class: 'lead', text: _t('Junta todos os números de memória do caso — heap dump, histograma, thread dump, GC log, NMT e javacore — para comparar o heap Java com o resto do processo. Útil quando o processo (RSS, limite do contêiner) cresce mas o heap não.') })];
    const F = n.figures || {};
    const nf = (n.nmt && n.nmt.facts) || {};
    const src = (x) => (x ? x.src : null);
    const tile = (title, help, value, hint, missing, tone) => h('div', { class: `tile${missing ? ' off' : ''}${tone ? ` t-${tone}` : ''}` },
      h('div', { class: 'tt' }, _t(title), helpBtn(help)), h('div', { class: 'v', text: _t(String(value)) }), h('div', { class: 'muted small', text: hint ? _t(String(hint)) : '' }));
    const stTop = n.threads ? Object.entries(n.threads.byState).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, c]) => `${c} ${k}`).join(', ') : '';
    const gs = n.gc && n.gc.summary;
    out.push(h('h3', null, _t('Números-chave'), helpBtn('nat.tiles')), h('div', { class: 'tiles', 'data-guide': 'native-summary' },
      tile(_t('Heap em uso'), 'nat.heapUsed', F.heapUsed ? fmtB(F.heapUsed.bytes) : '—', src(F.heapUsed) || _t('falta: heap dump, histograma, javacore ou GC log'), !F.heapUsed),
      tile(_t('Heap comprometido'), 'nat.heapCommitted', F.heapCommitted ? fmtB(F.heapCommitted.bytes) : '—', src(F.heapCommitted) || _t('falta: NMT, GC log ou javacore'), !F.heapCommitted),
      tile(_t('Limite do heap (-Xmx)'), 'nat.heapLimit', F.heapLimit ? fmtB(F.heapLimit.bytes) : '—', src(F.heapLimit) || 'falta: NMT', !F.heapLimit),
      tile(_t('Nativo fora do heap'), 'nat.nonHeap', nf.nonHeapCommittedBytes != null ? fmtB(nf.nonHeapCommittedBytes) : '—', n.nmt ? _t`NMT "${n.nmt.label}" (comprometido)` : _t('falta: NMT'), nf.nonHeapCommittedBytes == null),
      tile('Threads', 'nat.threads', nf.threads != null ? fmtN(nf.threads) : n.threads ? fmtN(n.threads.count) : '—', nf.threads != null ? _t`NMT; pilhas ${fmtB(nf.threadStackCommittedBytes)} comprometidas` : n.threads ? _t`thread dump: ${stTop}` : _t('falta: thread dump ou NMT'), nf.threads == null && !n.threads),
      tile(_t('Classes'), 'nat.classes', nf.classes != null ? fmtN(nf.classes) : n.heap ? fmtN(n.heap.classes) : '—', nf.classes != null ? 'carregadas (NMT)' : n.heap ? _t('com instâncias no heap dump') : _t('falta: NMT ou heap dump'), nf.classes == null && !n.heap),
      tile(_t('Sobrecarga de GC'), 'gc.overhead', gs && gs.gcOverheadPct != null ? `${gs.gcOverheadPct}%` : '—', gs ? _t`${fmtN(gs.count)} pausas, maior ${fmtMs(gs.maxPauseMs)}` : _t('falta: GC log'), !(gs && gs.gcOverheadPct != null)),
      tile(_t('Piso após Full GC'), 'gc.floor', gs ? (gs.risingFloorAfterFull ? 'subindo' : gs.fullCount ? _t('estável') : _t('sem Full GC')) : '—', gs && (gs.floorsAfterFull || []).length ? (gs.floorsAfterFull || []).slice(-5).map(fmtB).join(' → ') : gs ? _t('nenhum Full GC no log') : _t('falta: GC log'), !gs, gs && gs.risingFloorAfterFull ? 'warn' : null)));
    const gauge = heapGauge(F);
    if (gauge) out.push(h('h3', null, _t('Heap: em uso × comprometido × limite'), helpBtn('nat.gauge')), gauge);
    if (n.nmt && n.nmt.rows.length) out.push(h('h3', null, _t('Composição da memória rastreada pela JVM (NMT)'), helpBtn('nat.compose')), nmtStack(n.nmt));
    out.push(h('div', { class: 'cards' },
      h('section', { class: 'card know', 'aria-label': _t('Leituras cruzadas') }, h('h3', null, _t('Leituras cruzadas'), helpBtn('nat.readings')),
        n.readings.length ? h('ul', null, n.readings.map((r) => h('li', null, r.text, h('div', { class: 'muted small', text: _t`fonte: ${r.source}` })))) : h('p', { class: 'muted', text: _t('Nenhuma fonte de memória no caso ainda.') })),
      h('section', { class: 'card cannot', 'aria-label': _t('O que falta') }, h('h3', null, _t('O que estes artefatos não medem'), helpBtn('nat.missing')),
        n.missing.length ? h('ul', null, n.missing.map((x) => h('li', { text: x }))) : h('p', { class: 'muted', text: _t('Todas as fontes desta vista estão presentes.') }),
        h('p', { class: 'muted small', text: _t('Memória de bibliotecas nativas (JNI, glibc arenas, mmap de terceiros) não aparece em nenhuma destas fontes; compare o comprometido do NMT com o RSS do processo (ps, top, /proc/<pid>/status).') }))));
    if (n.nmtCompare) {
      const c = n.nmtCompare;
      const max = Math.max(1, ...c.rows.map((r) => Math.abs(r.deltaBytes)));
      out.push(h('h3', null, _t`Variação entre coletas NMT: "${c.from.label}" → "${c.to.label}"`, helpBtn('nat.nmtDiff')),
        table({ caption: _t('Variação NMT'), rows: c.rows.filter((r) => r.beforeBytes || r.afterBytes), cols: [
          { k: 'category', label: _t('Categoria'), help: 'nmt.category', render: (r) => h('span', null, r.category, r.heap ? h('span', { class: 'muted', text: _t(' (heap Java)') }) : null) },
          { k: 'beforeBytes', label: _t('Antes'), help: 'nmt.before', num: true, render: (r) => fmtB(r.beforeBytes) },
          { k: 'afterBytes', label: _t('Depois'), help: 'nmt.after', num: true, render: (r) => fmtB(r.afterBytes) },
          { k: 'deltaBytes', label: _t('Variação'), help: 'nmt.delta', num: true, render: (r) => h('span', { class: r.deltaBytes > 0 && !r.heap ? 'warn' : null, text: `${r.deltaBytes > 0 ? '+' : r.deltaBytes < 0 ? '−' : ''}${fmtB(Math.abs(r.deltaBytes))}${r.deltaPct != null ? ` (${r.deltaPct > 0 ? '+' : ''}${r.deltaPct}%)` : ''}` }) },
          { k: 'bar', label: _t('Proporção'), help: 'mem.bar', render: (r) => h('div', { class: 'barcell' }, h('div', { class: 'bar', style: `width:${Math.max(1, Math.round((Math.abs(r.deltaBytes) / max) * 100))}%;${r.deltaBytes < 0 ? 'background:var(--ok)' : r.heap ? '' : 'background:var(--warn)'}` })) },
        ] }));
    }
    if (n.gc) {
      const g = n.gc.summary;
      out.push(h('h3', null, `GC log: ${n.gc.label}`, helpBtn('nat.gc')), h('dl', { class: 'grid2' },
        h('dt', null, _t('Pausas'), helpBtn('gc.count')), h('dd', { text: _t`${fmtN(g.count)} (${fmtN(g.fullCount)} Full)` }),
        h('dt', null, _t('Tempo total em pausa'), helpBtn('gc.total')), h('dd', { text: fmtMs(g.totalPauseMs) }),
        h('dt', null, _t('Maior pausa'), helpBtn('gc.max')), h('dd', { text: fmtMs(g.maxPauseMs) }),
        h('dt', null, _t('Sobrecarga de GC'), helpBtn('gc.overhead')), h('dd', { text: g.gcOverheadPct == null ? '—' : _t`${g.gcOverheadPct}% de ${g.spanS} s` }),
        h('dt', null, _t('Piso após Full GC subindo'), helpBtn('gc.floor')), h('dd', { text: g.risingFloorAfterFull ? _t('sim') : _t('não') })), gcChart(n.gc.series));
    }
    if (n.nmt) {
      const max = Math.max(1, ...n.nmt.rows.map((r) => r.committedBytes));
      out.push(h('h3', null, `Native Memory Tracking: ${n.nmt.label}`, helpBtn('nat.nmt')), n.nmt.total ? h('p', { text: _t`Total: reservado ${fmtB(n.nmt.total.reservedBytes)}, comprometido ${fmtB(n.nmt.total.committedBytes)}.` }) : null,
        table({ caption: 'NMT', rows: n.nmt.rows, cols: [
          { k: 'category', label: _t('Categoria'), help: 'nmt.category' },
          { k: 'committedBytes', label: _t('Comprometido'), help: 'nmt.committed', num: true, render: (r) => fmtB(r.committedBytes) },
          { k: 'bar', label: _t('Proporção'), help: 'mem.bar', render: (r) => h('div', { class: 'barcell' }, h('div', { class: 'bar', style: `width:${Math.max(1, Math.round((r.committedBytes / max) * 100))}%` })) },
          { k: 'reservedBytes', label: _t('Reservado'), help: 'nmt.reserved', num: true, render: (r) => fmtB(r.reservedBytes) },
        ] }));
    }
    if (n.javacore) {
      const j = n.javacore;
      out.push(h('h3', null, `javacore: ${j.label}`, helpBtn('nat.javacore')), h('dl', { class: 'grid2' },
        h('dt', null, _t('Heap total'), helpBtn('j9.total')), h('dd', { text: fmtB(j.memory.totalBytes) }),
        h('dt', null, _t('Heap em uso'), helpBtn('j9.inUse')), h('dd', { text: fmtB(j.memory.inUseBytes) }),
        h('dt', null, _t('Heap livre'), helpBtn('j9.free')), h('dd', { text: fmtB(j.memory.freeBytes) })));
      if (j.nativeMemory.length) out.push(h('h3', null, _t('Memória nativa (NATIVEMEMINFO)'), helpBtn('j9.native')), table({ caption: 'NATIVEMEMINFO', rows: j.nativeMemory.slice(0, 200), cols: [
        { k: 'name', label: _t('Componente'), help: 'j9.component', render: (r) => h('span', { style: `padding-left:${r.depth * 14}px`, text: r.name }) },
        { k: 'bytes', label: _t('Bytes'), help: 'j9.bytes', num: true, render: (r) => fmtB(r.bytes) },
        { k: 'allocations', label: _t('Alocações'), help: 'j9.allocs', num: true, render: (r) => fmtN(r.allocations) },
      ] }));
      if (j.cgroup && j.cgroup.length) out.push(h('h3', null, _t('Limites do contêiner (cgroup)'), helpBtn('j9.cgroup')), h('dl', { class: 'grid2', 'data-guide': 'container-limits' }, j.cgroup.flatMap((c) => [h('dt', { text: c.key }), h('dd', { class: 'mono', text: cgroupValue(c) })])));
    }
    const S0 = n.sources;
    const has = (x) => (Array.isArray(x) ? (x.length ? x.join(', ') : null) : x);
    const SRC = [
      [_t('Thread dump'), S0.threadDump, _t('Número de threads e estados; estimativa de reserva de pilha.'), 'jcmd <pid> Thread.print -l'],
      [_t('Heap dump'), S0.heapDump, _t('Heap em uso (objetos vivos), classes com instâncias, maiores retentores.'), 'jcmd <pid> GC.heap_dump /caminho/heap.hprof'],
      [_t('Histograma de classes'), S0.histogram, _t('Heap em uso por classe (bytes rasos), sem gerar dump completo.'), 'jcmd <pid> GC.class_histogram'],
      ['GC log', S0.gcLog, _t('Heap antes/depois de cada GC, heap comprometido, pausas e piso após Full GC.'), _t('java -Xlog:gc:file=gc.log:time,uptime,level,tags …   (JDK 9+)   ou, no JDK 8:   java -Xloggc:gc.log -XX:+PrintGCDetails -XX:+PrintGCDateStamps -XX:+PrintGCTimeStamps …   (na inicialização)')],
      [_t('NMT (2 coletas ou mais)'), has(S0.nmt), _t('Memória comprometida por categoria (heap, threads, classes, JIT, GC…), -Xmx, nº de threads e classes; crescimento entre coletas.'), _t('java -XX:NativeMemoryTracking=summary …   e depois: jcmd <pid> VM.native_memory summary  (repita após um intervalo)')],
      [_t('javacore (OpenJ9)'), S0.javacore, _t('Heap total/em uso/livre, memória nativa por componente e limites do contêiner.'), _t('jcmd <pid> Dump.java   ou   kill -3 <pid>')],
    ];
    out.push(h('h3', null, _t('Fontes desta vista'), helpBtn('nat.sources')), h('p', { class: 'muted', text: _t('Anexe as que faltam na etapa 1 (Artefatos). Todas são lidas na triagem; nenhuma precisa de "aprofundar".') }),
      h('table', { class: 'data' }, h('caption', { class: 'sr', text: _t('Fontes de memória') }),
        h('thead', null, h('tr', null, [_t('Fonte'), _t('No caso'), _t('O que acrescenta'), _t('Como coletar')].map((x) => h('th', { scope: 'col', text: x })))),
        h('tbody', null, SRC.map(([name, got, adds, cmd]) => h('tr', null,
          h('th', { scope: 'row', text: name }),
          h('td', null, got ? h('span', { class: 'badge b-confirmado', title: got, text: _t('presente') }) : h('span', { class: 'badge', text: _t('ausente') }), got ? h('div', { class: 'muted small mono', text: got }) : null),
          h('td', { text: adds }),
          h('td', null, h('code', { class: 'mono small', text: cmd }), ' ', h('button', { type: 'button', class: 'link', 'aria-label': _t`Copiar comando: ${name}`, onclick: () => copyText(cmd) , text: _t('copiar') })))))));
    return out;
  }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); say(_t('Comando copiado.')); } catch { say(_t('Não foi possível copiar; selecione o texto manualmente.')); }
  }
  function cgroupValue({ key, value }) {
    const raw = String(value).trim();
    if (/^(?:max|-1)$/i.test(raw) && /limit|quota|max/i.test(key)) return _t`${raw} (sem limite)`;
    if (!/memory|bytes/i.test(key) || !/^\d+(?:\s*(?:B|bytes))?$/i.test(raw)) return raw;
    const n = Number(raw.replace(/\s*(?:B|bytes)$/i, ''));
    return Number.isFinite(n) ? `${raw} (${fmtB(n)})` : raw;
  }
  function heapGauge(F) {
    const used = F.heapUsed && F.heapUsed.bytes; const com = F.heapCommitted && F.heapCommitted.bytes; const lim = F.heapLimit && F.heapLimit.bytes;
    if (used == null || (com == null && lim == null)) return null;
    const max = Math.max(used, com || 0, lim || 0) || 1;
    const pct = (v) => `${Math.max(0.5, (v / max) * 100).toFixed(2)}%`;
    return h('div', { class: 'gauge', role: 'img', 'aria-label': _t`Heap em uso ${fmtB(used)}${com != null ? _t`, comprometido ${fmtB(com)}` : ''}${lim != null ? _t`, limite ${fmtB(lim)}` : ''}` },
      h('div', { class: 'g-track' },
        lim != null ? h('div', { class: 'g-lim', style: `width:${pct(lim)}`, title: _t`Limite (-Xmx): ${fmtB(lim)}` }) : null,
        com != null ? h('div', { class: 'g-com', style: `width:${pct(com)}`, title: _t`Comprometido: ${fmtB(com)}` }) : null,
        h('div', { class: 'g-used', style: `width:${pct(used)}`, title: _t`Em uso: ${fmtB(used)}` })),
      h('div', { class: 'legend' },
        h('span', null, h('i', { style: 'background:var(--accent);height:10px' }), _t`em uso ${fmtB(used)}`),
        com != null ? h('span', null, h('i', { style: 'background:var(--st-waiting);height:10px' }), `comprometido ${fmtB(com)}`) : null,
        lim != null ? h('span', null, h('i', { style: 'background:var(--chip);border:1px solid var(--line);height:10px' }), `limite ${fmtB(lim)}`) : null));
  }
  const NMT_COLORS = ['var(--accent)', '#e07a5f', '#81b29a', '#f2cc8f', '#9c89b8', '#4ea8de', '#c9ada7', 'var(--st-other)'];
  function nmtStack(nmt) {
    const rows = nmt.rows.filter((r) => r.committedBytes > 0);
    const heap = rows.filter((r) => r.category === 'Java Heap');
    const rest = rows.filter((r) => r.category !== 'Java Heap');
    const shown = [...heap, ...rest.slice(0, 6)];
    const other = rest.slice(6).reduce((s, r) => s + r.committedBytes, 0);
    const segs = [...shown.map((r) => ({ name: r.category, bytes: r.committedBytes })), ...(other ? [{ name: _t('Outras'), bytes: other }] : [])];
    const total = segs.reduce((s, x) => s + x.bytes, 0) || 1;
    return h('figure', { class: 'fig' },
      h('div', { class: 'stackbar', role: 'img', 'aria-label': _t`Composição: ${segs.map((x) => `${x.name} ${fmtB(x.bytes)}`).join('; ')}` },
        segs.map((x, i) => h('div', { style: `width:${((x.bytes / total) * 100).toFixed(2)}%;background:${NMT_COLORS[i % NMT_COLORS.length]}`, title: `${x.name}: ${fmtB(x.bytes)} (${((x.bytes / total) * 100).toFixed(1)}%)` }))),
      h('div', { class: 'legend' }, segs.map((x, i) => h('span', null, h('i', { style: `background:${NMT_COLORS[i % NMT_COLORS.length]};height:10px` }), `${x.name} ${fmtB(x.bytes)} (${((x.bytes / total) * 100).toFixed(1)}%)`))),
      h('figcaption', { class: 'muted small', text: _t`Total comprometido rastreado: ${fmtB(nmt.total ? nmt.total.committedBytes : total)}. Java Heap é o heap; o resto é memória nativa da JVM.` }));
  }
  // A "nice" step (1, 2 or 5 × 10^k) so that `max / step` gives about `n` intervals.
  const niceStep = (max, n) => { const raw = max / n; const p = 10 ** Math.floor(Math.log10(raw || 1)); return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= raw) || raw; };
  const fmtSec = (v) => (v >= 120 ? `${(v / 60).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} min` : `${v.toLocaleString(LOCALE, { maximumFractionDigits: v < 10 ? 2 : 1 })} s`);
  function gcChart(series) {
    const B = (series && series.buckets) || [];
    if (!B.length) return null;
    const W = 900; const H = 300; const L = 70; const R = 14; const T = 12; const BOT = 34;
    const MiB = 1024 * 1024;
    const mid = (b) => (b.t0 + b.t1) / 2;
    const x0 = series.grouped ? B[0].t0 : mid(B[0]);
    const x1 = series.grouped ? B[B.length - 1].t1 : mid(B[B.length - 1]);
    const top = Math.max(...B.map((b) => Math.max(b.heapBytes, b.beforeMax))) || 1;
    const yStep = niceStep(top / MiB, 5) * MiB;
    const yMax = Math.ceil((top * 1.02) / yStep) * yStep;
    const X = (v) => L + ((v - x0) / (x1 - x0 || 1)) * (W - L - R);
    const Y = (v) => T + (1 - v / yMax) * (H - T - BOT);
    const pts = (f) => B.map((b) => [X(mid(b)), Y(f(b))]);
    const path = (p) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const before = pts((b) => b.beforeMax);
    const floor = pts((b) => b.afterMin);
    // heap size changes in steps: draw it as a staircase
    const heapPath = B.filter((b) => b.heapBytes).map((b, i) => `${i ? 'L' : 'M'}${X(series.grouped ? b.t0 : mid(b)).toFixed(1)},${Y(b.heapBytes).toFixed(1)} H${X(series.grouped ? b.t1 : mid(b)).toFixed(1)}`).join(' ');
    const yTicks = []; for (let v = 0; v <= yMax + 1; v += yStep) yTicks.push(v);
    const xStep = series.timed ? niceStep(x1 - x0 || 1, 6) : Math.max(1, Math.round(niceStep(x1 - x0 || 1, 6)));
    const xTicks = []; for (let v = Math.ceil(x0 / xStep) * xStep; v <= x1 + 1e-9; v += xStep) xTicks.push(v);
    const xLabel = (v) => (series.timed ? fmtSec(v) : `#${Math.round(v) + 1}`);
    const tip = (b) => [
      series.grouped ? (series.timed ? _t`${fmtSec(b.t0)} a ${fmtSec(b.t1)}` : '') : (series.timed ? fmtSec(b.t0) : ''),
      b.count > 1 ? _t`${b.count} pausas` : null,
      _t`antes do GC (máximo): ${fmtB(b.beforeMax)}`,
      _t`depois do GC (mínimo): ${fmtB(b.afterMin)}`,
      b.heapBytes ? _t`tamanho do heap: ${fmtB(b.heapBytes)}` : null,
      b.full ? _t`Full GC: ${b.full}` : null,
      _t`maior pausa: ${fmtMs(b.pauseMsMax)}`,
    ].filter(Boolean).join('\n');
    const span = series.timed ? fmtSec(series.to - series.from) : null;
    const caption = series.grouped
      ? (series.timed ? _t`${series.count.toLocaleString(LOCALE)} pausas em ${span}, agrupadas em ${B.length} intervalos de ${fmtMs(series.bucketS * 1000)}. Cada intervalo mostra o maior heap antes de um GC e o menor depois (piso); passe o mouse para ver os números.` : _t`${series.count.toLocaleString(LOCALE)} pausas agrupadas em ${B.length} intervalos. Cada intervalo mostra o maior heap antes de um GC e o menor depois (piso).`)
      : (span ? _t`${series.count} pausas em ${span}; passe o mouse para ver os números.` : _t`${series.count} pausas; passe o mouse para ver os números.`);
    const bw = (b) => Math.max(2, series.grouped ? X(b.t1) - X(b.t0) : (W - L - R) / B.length);
    return h('figure', { class: 'fig xp-src gc-chart', 'data-xp-title': _t('Heap antes e depois de cada GC') },
      h('div', { class: 'legend' },
        h('span', null, h('i', { style: 'background:var(--warn)' }), _t('heap antes do GC (pico)')),
        h('span', null, h('i', { style: 'background:var(--accent)' }), _t('heap depois do GC (piso)')),
        h('span', null, h('i', { class: 'swatch', style: 'background:var(--warn);opacity:.22' }), _t('faixa entre os dois')),
        h('span', null, h('i', { style: 'background:none;border-top:2px dashed var(--muted);height:0' }), _t('tamanho do heap')),
        B.some((b) => b.full) ? h('span', null, h('i', { class: 'swatch', style: 'background:var(--bad);border-radius:50%;width:8px;height:8px' }), _t('Full GC')) : null,
        helpBtn('gc.chart')),
      s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': _t('Heap antes e depois de cada GC ao longo do tempo') },
        ...yTicks.map((v) => s('g', null,
          s('line', { x1: L, y1: Y(v), x2: W - R, y2: Y(v), style: `stroke:var(--line);${v ? 'stroke-dasharray:3 4' : ''}` }),
          s('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'axis', text: v ? fmtB(v) : '0' }))),
        ...xTicks.map((v) => s('g', null,
          s('line', { x1: X(v), y1: H - BOT, x2: X(v), y2: H - BOT + 5, style: 'stroke:var(--line)' }),
          s('text', { x: X(v), y: H - BOT + 18, 'text-anchor': 'middle', class: 'axis', text: xLabel(v) }))),
        s('path', { d: `${path(before)} ${path([...floor].reverse()).replace(/^M/, 'L')} Z`, style: 'fill:var(--warn);opacity:.18;stroke:none' }),
        heapPath ? s('path', { d: heapPath, style: 'fill:none;stroke:var(--muted);stroke-width:1.5;stroke-dasharray:6 4' }) : null,
        s('path', { d: path(before), style: 'fill:none;stroke:var(--warn);stroke-width:1.5;stroke-linejoin:round' }),
        s('path', { d: path(floor), style: 'fill:none;stroke:var(--accent);stroke-width:2.2;stroke-linejoin:round' }),
        (() => {
          const last = B[B.length - 1];
          const txt = last.heapBytes ? _t`piso no fim: ${fmtB(last.afterMin)} (${Math.round((last.afterMin / last.heapBytes) * 100)}% do heap)` : _t`piso no fim: ${fmtB(last.afterMin)}`;
          return s('text', { x: W - R - 4, y: Y(last.afterMin) + 16, 'text-anchor': 'end', class: 'axis', style: 'fill:var(--accent)', text: txt });
        })(),
        ...B.filter((b) => b.full).map((b) => s('circle', { cx: X(mid(b)), cy: Y(b.afterMin), r: 4, style: 'fill:var(--bad);stroke:var(--bg);stroke-width:1' })),
        ...B.map((b) => s('rect', { class: 'gc-hit', x: X(series.grouped ? b.t0 : mid(b)) - (series.grouped ? 0 : bw(b) / 2), y: T, width: bw(b), height: H - T - BOT }, s('title', { text: tip(b) })))),
      h('figcaption', { class: 'muted small', text: caption }));
  }

  // ---------- Configurações ----------
  async function vSettings() {
    const st = S.settings || await api('GET', '/api/settings');
    S.health = (await api('GET', `/api/state?instance=${encodeURIComponent(S.iid)}`)).health;
    const rootIn = h('input', { type: 'text', size: 50, placeholder: hostExample('C:\\dumps', '/var/dumps'), 'aria-label': _t('Nova pasta permitida'),
      oninput: () => { for (const b of document.querySelectorAll('#main > .errbox.alert-msg')) b.remove(); },
      onkeydown: (e) => { if (e.key === 'Enter' && rootIn.value.trim()) save({ allowedRoots: [...st.allowedRoots, rootIn.value.trim()] }); } });
    const jdmpviewIn = h('input', { type: 'text', size: 50, value: st.jdmpviewPath || '', placeholder: _t('Caminho absoluto do jdmpview'), 'aria-label': _t('Caminho do jdmpview local') });
    const save = async (patch) => { try { S.settings = await api('PUT', '/api/settings', patch); say(_t('Configurações salvas.')); render(); } catch (e) { alertBox(e.message); } };
    const hl = S.health;
    const out = [h('h2', null, _t('Configurações'), helpBtn('step.settings')),
      h('p', { class: 'lead', text: _t('Só você altera estas opções, por esta página; o agente não consegue mudar pastas permitidas, Xmx nem o motor.') }),
      h('h3', null, _t('Onde o canvas está rodando'), helpBtn('set.runtime')),
      runtimeBox(),
      h('h3', null, _t('Pastas permitidas'), helpBtn('set.roots')),
      h('p', { class: 'muted small', text: _t('O canvas só lê arquivos por caminho dentro destas pastas (em Artefatos → Usar de uma pasta do seu computador). Enviar arquivos funciona sem elas.') }),
      (st.roots || []).length ? h('ul', { class: 'root-list' }, st.roots.map((r) => h('li', null,
        h('span', { class: 'mono', text: r.display }),
        r.display !== r.path ? h('span', { class: 'muted small', text: _t`(no contêiner: ${r.path})` }) : null,
        r.exists ? null : h('span', { class: 'badge lk-possível', title: _t('A pasta não existe onde o canvas roda: foi apagada, renomeada, ou não foi compartilhada com o contêiner.'), text: _t('não encontrada') }),
        h('button', { type: 'button', onclick: () => save({ allowedRoots: st.allowedRoots.filter((x) => x !== r.path) }), text: _t('Remover') })))) : h('p', { class: 'muted', text: _t('Nenhuma pasta permitida ainda.') }),
      h('div', { class: 'toolbar' }, field(_t('Adicionar uma pasta do seu computador'), 'set.roots', rootIn), h('button', { type: 'button', onclick: () => rootIn.value.trim() && save({ allowedRoots: [...st.allowedRoots, rootIn.value.trim()] }), text: _t('Adicionar pasta') })),
      h('h3', null, _t('Idioma'), helpBtn('set.locale')),
      h('div', { class: 'toolbar' }, field(_t('Idioma da interface e das respostas ao agente'), 'set.locale',
        select([['', _t`Automático (VS Code: ${LOCALE_NAMES[pickLocale([...(navigator.languages || []), navigator.language])]})`], ...LOCALES.map((l) => [l, LOCALE_NAMES[l]])], st.locale || '',
          async (v) => { try { await api('PUT', '/api/settings', { locale: v || null }); location.reload(); } catch (e) { alertBox(e.message); } }, _t('Idioma')))),
      h('h3', null, _t('Privacidade'), helpBtn('set.masking')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: st.masking, disabled: true }), _t('Mascarar CPF, CNPJ, e-mail, tokens e números longos (sempre ligado para o agente)')),
      h('h3', null, _t('Motor de heap'), helpBtn('set.engine')),
      h('p', { text: _t('Opcional: use um jdmpview confiável instalado localmente para PHD. Ele roda fora do contêiner, sem isolamento de rede ou limite de recursos do Docker. HPROF continua usando Docker.') }),
      h('div', { class: 'toolbar' }, jdmpviewIn, h('button', { type: 'button', onclick: () => save({ jdmpviewPath: jdmpviewIn.value.trim() || null }), text: _t('Salvar motor PHD') })),
      h('div', { class: 'toolbar' },
        field(_t('Xmx do MAT em GiB (vazio = automático)'), 'set.xmx', h('input', { type: 'number', min: 1, max: 64, value: st.xmxGiB || '', onchange: (e) => save({ xmxGiB: e.target.value ? Number(e.target.value) : null }) })),
        field(_t('Limite de upload (GiB)'), 'set.upload', h('input', { type: 'number', min: 1, max: 200, value: st.maxUploadGiB, onchange: (e) => save({ maxUploadGiB: Number(e.target.value) }) }))),
      h('h3', null, _t('Saúde do ambiente'), helpBtn('set.health')),
      h('dl', { class: 'grid2' },
        h('dt', null, 'Docker', helpBtn('set.docker')), h('dd', { text: hl.docker.available ? _t`disponível (${fmtB(hl.docker.memTotal)} de memória, ${hl.docker.cpus} CPUs)` : _t`indisponível: ${hl.docker.reason}` }),
        h('dt', null, _t('Arquivos do motor'), helpBtn('set.engineFiles')), h('dd', { text: hl.engineFiles ? _t('presentes') : _t('ausentes — o motor Docker fica desabilitado (veja o README)') }),
        h('dt', null, _t('Pasta de dados'), helpBtn('set.dataDir')), h('dd', { class: 'mono', text: hl.dataDir }),
        h('dt', null, _t('Análise em execução'), helpBtn('set.queue')), h('dd', { text: hl.runningJob || _t('nenhuma') })),
      h('h3', null, _t('Casos'), helpBtn('set.cases')),
      table({ caption: _t('Casos'), rows: S.cases.filter((c) => !c.error), cols: [
        { k: 'title', label: _t('Caso'), help: 'case.title' },
        { k: 'artifacts', label: _t('Artefatos'), help: 'case.artifacts', num: true },
        { k: 'sizeBytes', label: _t('Tamanho em disco'), help: 'case.size', num: true, render: (c) => fmtB(c.sizeBytes) },
        { k: 'ageDays', label: _t('Idade (dias)'), help: 'case.age', num: true },
        { k: 'act', label: _t('Ações'), help: 'case.actions', render: (c) => h('button', { type: 'button', onclick: async () => { S.caseId = c.id; renderCasePicker(); await requestDiscard(null); }, text: _t('Descartar caso…') }) },
      ] })];
    if (S.caseId) {
      const log = await api('GET', C('audit'));
      out.push(h('h3', null, _t('Registro do caso atual'), helpBtn('set.audit')), log.length ? table({ caption: _t('Registro'), rows: log.slice(-100).reverse(), cols: [
        { k: 'at', label: _t('Quando'), help: 'audit.at' }, { k: 'event', label: _t('Evento'), help: 'audit.event' }, { k: 'by', label: _t('Por'), help: 'audit.by' },
        { k: 'detail', label: _t('Detalhe'), help: 'audit.detail', render: (r) => Object.entries(r).filter(([k]) => !['at', 'event', 'by'].includes(k)).map(([k, v]) => `${k}=${v}`).join(' ') },
      ] }) : h('p', { class: 'muted', text: _t('Vazio.') }));
    }
    return out;
  }

  // ---------- boot ----------
  function connectEvents() {
    const es = new EventSource('/api/events');
    es.onmessage = async (m) => {
      let e; try { e = JSON.parse(m.data); } catch { return; }
      if (e.type === 'assistance' && e.instanceId === S.iid) { await assistant.refresh(); return; }
      if (e.type === 'instance' && e.instanceId === S.iid) {
        const inst = await api('GET', `/api/state?instance=${encodeURIComponent(S.iid)}`).then((x) => x.instance).catch(() => null);
        if (!inst) return;
        if (inst.caseId && inst.caseId !== S.caseId) { assistant.interrupt(); S.cases = await api('GET', '/api/cases'); S.caseId = inst.caseId; renderCasePicker(); await assistant.refresh(); }
        if (inst.focus && inst.focus.at !== S.focusAt) { S.focusAt = inst.focus.at; applyFocus(inst.focus, false); }
        return;
      }
      if (e.type === 'cases' || e.type === 'case') { S.cases = await api('GET', '/api/cases').catch(() => S.cases); renderCasePicker(); }
      if (e.type === 'settings') S.settings = await api('GET', '/api/settings').catch(() => S.settings);
      if ((e.caseId && e.caseId === S.caseId) || e.type === 'cases') { if (!document.querySelector('dialog[open]')) rerender(); }
    };
    es.onerror = () => say(_t('Conexão de atualizações interrompida; tentando de novo…'));
  }
  async function boot() {
    S.help = await fetch(`/help.${LOCALE}.json`).then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => fetch('/help.pt-BR.json').then((r) => r.json())).catch(() => ({}));
    for (const el of document.querySelectorAll('span[data-help]')) el.replaceWith(helpBtn(el.dataset.help));
    for (const b of document.querySelectorAll('nav [data-view]')) b.onclick = () => go(b.dataset.view);
    const navItems = $('#navItems');
    $('#navPrev').onclick = () => navItems.scrollBy({ left: -Math.max(120, navItems.clientWidth * 0.75), behavior: 'instant' });
    $('#navNext').onclick = () => navItems.scrollBy({ left: Math.max(120, navItems.clientWidth * 0.75), behavior: 'instant' });
    navItems.addEventListener('scroll', updateNavArrows);
    navItems.addEventListener('focusin', (e) => { if (matchMedia('(max-width: 900px)').matches) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
    new ResizeObserver(updateNavArrows).observe(navItems);
    $('#caseSelect').onchange = (e) => setCase(e.target.value);
    $('#newCase').onclick = newCase;
    try { await loadState(); runtimeChip(); } catch (e) { $('#main').replaceChildren(h('div', { class: 'errbox', text: _t`Falha ao iniciar: ${e.message}` })); return; }
    if (S.caseId && S.view === 'artifacts' && S.cases.find((c) => c.id === S.caseId && c.artifacts > 0)) S.view = 'overview';
    await render();
    await assistant.refresh();
    connectEvents();
  }
  boot();
})();
