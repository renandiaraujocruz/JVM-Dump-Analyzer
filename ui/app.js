'use strict';
import { createAssistant } from './assistant.js';
// JVM Dump Analyzer — client. Vanilla JS; every untrusted value goes through textContent (never innerHTML).
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const params = new URLSearchParams(location.search);
  const S = {
    iid: (params.get('instance') || 'navegador').slice(0, 128), caseId: null, view: 'artifacts', cases: [], settings: null, health: null,
    profiles: [], status: null, help: {}, focusSeq: 0, focusFinding: null, sel: null, renderTok: 0,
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
  const assistant = createAssistant({ h, helpBtn, api, navigate: navigateGuide, resolve: resolveGuideTarget,
    context: () => ({ instanceId: S.iid, caseId: S.caseId, view: S.view,
      snapshotId: ({ threads: S.thr, locks: S.lk, flame: S.flame }[S.view] || {}).snapshotId || undefined,
      selection: S.sel || undefined }) });

  const TYPE_LABEL = {
    'threaddump-hotspot': 'Thread dump HotSpot', 'threaddump-json': 'Thread dump JSON', javacore: 'javacore OpenJ9', histogram: 'Histograma',
    gclog: 'GC log', nmt: 'NMT', hprof: 'Heap dump HPROF', phd: 'Heap dump PHD', jfr: 'JFR', systemdump: 'System dump',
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
  const STATUS_PT = { ready: 'pronto', added: 'anexado (aguarda análise)', error: 'erro', pending: 'pendente', needs_deep: 'precisa aprofundar', unsupported: 'sem analisador' };
  const CAP_PT = { threads: 'threads', stacks: 'stacks', monitors: 'monitores', ownableSynchronizers: 'sincronizadores (j.u.c.)', cpu: 'CPU por thread', allocation: 'alocação por thread', heap: 'heap', virtualThreads: 'virtual threads', retained: 'tamanho retido', heapThreads: 'threads no heap', locals: 'locais por frame', shallow: 'bytes rasos', instances: 'instâncias', pauses: 'pausas de GC', native: 'memória nativa' };
  const WARN_PT = { virtual_threads_coverage: 'pode faltar virtual threads', no_ownable: 'dump sem -l (sem sincronizadores)', ownable_partial: 'sincronizadores parciais', json_no_states: 'JSON sem estados/locks' };
  const s = (tag, attrs = {}, ...kids) => h(tag, { ...attrs, svg: true }, ...kids);
  const fmtB = (n) => {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n); const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']; let i = 0; let v = a;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (n < 0 ? '−' : '') + (i ? v.toFixed(v < 10 ? 2 : 1) : v) + ' ' + u[i];
  };
  const fmtN = (n) => (n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('pt-BR'));
  const fmtMs = (n) => (n == null ? '—' : n >= 1000 ? (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' s' : Math.round(n).toLocaleString('pt-BR') + ' ms');
  const say = (t) => { $('#status').textContent = t; };
  const stChip = (st) => h('span', { class: `st st-${st || 'x'}`, text: st || '—' });

  async function api(method, url, body, raw) {
    const opt = { method, headers: {}, credentials: 'same-origin' };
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
    return h('button', { type: 'button', class: 'help', 'data-help': key, 'aria-label': `Ajuda: ${e ? e.t : key}` },
      h('svg', { svg: true, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('circle', { svg: true, cx: '8', cy: '4.6', r: '1.25' }), h('rect', { svg: true, x: '6.85', y: '7', width: '2.3', height: '5.6', rx: '1' })));
  }
  const lab = (text, key) => h('span', null, text, helpBtn(key));
  function showTip(btn) {
    const e = S.help[btn.dataset.help];
    const tip = $('#tip');
    tip.replaceChildren(h('b', { text: e ? e.t : btn.dataset.help }), e ? `${e.what} ${e.read}` : 'Sem ajuda cadastrada.', h('div', { class: 'muted', text: 'Clique para saber mais.' }));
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
    const sec = [['O que é', e.what], ['Como ler', e.read], ['Valor esperado', e.expected], ['Armadilha', e.pitfall], ['Fonte e momento', e.source], ['O que este dado não prova', e.notProve]];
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
      const label = c.sortable ? h('button', { type: 'button', class: 'sort', onclick: () => onSort(c.k), text: c.label + (active ? (order === 'asc' ? ' ▲' : ' ▼') : '') }) : c.label;
      return h('th', { scope: 'col', class: c.num ? 'num' : null, 'aria-sort': active ? (order === 'asc' ? 'ascending' : 'descending') : null }, h('span', { class: 'th-l' }, label, helpBtn(c.help)), c.filter || null);
    })));
    const tbody = h('tbody', null, rows.map((r) => {
      const key = rowKey ? rowKey(r) : null;
      const tr = h('tr', { class: key && key === selected ? 'sel' : null, tabindex: onRow ? '0' : null, 'data-key': key });
      if (onRow) { tr.addEventListener('click', () => onRow(r)); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRow(r); } }); }
      for (const c of cols) { const v = c.render ? c.render(r) : r[c.k]; tr.append(h('td', { class: (c.num ? 'num ' : '') + (c.mono ? 'mono' : '') }, v == null ? '—' : v)); }
      return tr;
    }));
    return h('table', { class: cls || null, 'data-guide': { Threads: 'threads-table', Locks: 'lock-table' }[caption] }, caption ? h('caption', { class: 'sr', text: caption }) : null, thead, tbody);
  }
  // Paginação: anterior/próxima, números das páginas próximas (com primeira e última sempre visíveis) e a faixa de
  // itens exibida. Os botões ficam em posições fixas para não "andarem" sob o cursor ao trocar de página.
  function pager(res, onPage, label = 'Paginação') {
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
      nums.push(h('button', { type: 'button', class: `pg-num${p === cur ? ' on' : ''}`, 'aria-current': p === cur ? 'page' : null, 'aria-label': `Página ${p}`, onclick: () => p !== cur && onPage(p), text: fmtN(p) }));
      prev = p;
    }
    return h('div', { class: 'pager', role: 'navigation', 'aria-label': label },
      h('button', { type: 'button', class: 'pg-step', disabled: cur <= 1, onclick: () => onPage(cur - 1), 'aria-label': 'Página anterior', text: '‹ Anterior' }),
      pages > 1 ? h('span', { class: 'pg-nums' }, nums) : null,
      h('button', { type: 'button', class: 'pg-step', disabled: cur >= pages, onclick: () => onPage(cur + 1), 'aria-label': 'Próxima página', text: 'Próxima ›' }),
      h('span', { class: 'pg-info' }, res.total ? `${fmtN(first)}–${fmtN(last)} de ${fmtN(res.total)} itens` : 'nenhum item'));
  }
  const field = (label, key, control) => h('label', null, h('span', null, label, helpBtn(key)), control);
  function select(opts, value, onchange, aria) {
    const el = h('select', { 'aria-label': aria, onchange: (e) => onchange(e.target.value) }, opts.map(([v, t]) => h('option', { value: v, text: t })));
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
    return cap ? cap.textContent : 'Detalhe';
  }
  function setXp(wrap, on) {
    const btn = wrap.querySelector(':scope > .xp-head .xp-btn');
    wrap.classList.toggle('full', on);
    btn.setAttribute('aria-expanded', String(on));
    btn.setAttribute('aria-label', `${on ? 'Fechar tela cheia' : 'Expandir para tela cheia'}: ${wrap.dataset.xpT}`);
    btn.querySelector('.xp-ico').textContent = on ? '✕' : '⤢';
    btn.querySelector('.xp-lbl').textContent = on ? 'Fechar' : 'Expandir';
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
    say('Larguras das colunas restauradas.');
  }
  function resizable(root) {
    for (const tbl of root.querySelectorAll('table')) {
      const row = tbl.tHead && tbl.tHead.rows[0];
      if (!row || tbl.dataset.colKey) continue;
      const key = tableKey(tbl);
      tbl.dataset.colKey = key;
      const ths = [...row.cells];
      const saved = colWidths.get(key);
      if (saved && saved.length === ths.length) applyWidths(tbl, saved);
      ths.forEach((th, i) => {
        const label = plainText(th) || `coluna ${i + 1}`;
        const grip = h('span', { class: 'col-rsz', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical',
          'aria-label': `Redimensionar a coluna ${label}`, title: 'Arraste para mudar a largura · duplo clique restaura' });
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
        if (el.closest('.xp, details, .finding, dialog')) continue;
        const title = xpTitle(el);
        const nth = root.querySelectorAll(`.xp[data-xp-t="${CSS.escape(title)}"]`).length;
        const btn = h('button', { type: 'button', class: 'xp-btn', 'aria-expanded': 'false', title: 'Ocupar a tela inteira para ver melhor (Esc fecha)' }, h('span', { class: 'xp-ico', 'aria-hidden': 'true', text: '⤢' }), h('span', { class: 'xp-lbl', text: 'Expandir' }));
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
    const inst = st.instance;
    if (inst && inst.caseId && S.cases.some((c) => c.id === inst.caseId)) S.caseId = inst.caseId;
    else if (!S.caseId && S.cases.length) S.caseId = S.cases[0].id;
    renderCasePicker();
    if (inst && inst.focus && inst.seq !== S.focusSeq) { S.focusSeq = inst.seq; applyFocus(inst.focus, false); }
  }
  function renderCasePicker() {
    const sel = $('#caseSelect');
    sel.replaceChildren(...(S.cases.length ? S.cases.map((c) => h('option', { value: c.id, text: c.error ? `${c.id} (ilegível)` : c.title })) : [h('option', { value: '', text: '(nenhum caso)' })]));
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
      if (!fromUser) say('O agente abriu uma evidência no canvas.');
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
      if (!xp) throw new Error('Este alvo não tem painel expansível.');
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
    return h('div', { class: 'infobox' }, 'Você está vendo a evidência do achado ', h('button', { type: 'button', class: 'link', onclick: () => { S.view = 'findings'; render(); }, text: S.focusFinding }), '. ',
      h('button', { type: 'button', class: 'link', onclick: () => { S.focusFinding = null; render(); }, text: 'Limpar foco' }));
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
      nodes = [h('div', { class: 'errbox' }, h('b', { text: 'Não foi possível carregar esta vista. ' }), e.message, e.status === 401 ? ' Recarregue a página do canvas.' : '')];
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
    return [h('h2', { text: 'Comece criando um caso' }),
      h('p', { class: 'lead', text: 'Um caso agrupa os dumps de um mesmo problema (vários thread dumps, histogramas, heap dumps). Os dados ficam só nesta máquina, na pasta de dados da extensão.' }),
      h('button', { type: 'button', class: 'primary', onclick: newCase, text: 'Novo caso' })];
  }

  async function newCase() {
    const title = await prompt('Novo caso', [['title', 'Título do caso', 'text', 'ex.: lentidão no checkout em 03/12'], ['description', 'Descrição (opcional)', 'textarea', '']]);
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
      $('#dlgTitle').textContent = title;
      const inputs = {};
      $('#dlgBody').replaceChildren(...fields.map(([k, label, type, ph]) => {
        const el = type === 'textarea' ? h('textarea', { name: k, placeholder: ph }) : h('input', { name: k, type, placeholder: ph, required: k === fields[0][0] });
        inputs[k] = el;
        return h('p', null, h('label', null, h('span', { text: label }), h('br'), el));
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
      $('#dlgTitle').textContent = title;
      $('#dlgBody').replaceChildren(...[body].flat(Infinity).filter((n) => n != null && n !== false));
      const ok = $('#dlgOk');
      ok.textContent = okText; ok.className = danger ? 'danger' : 'primary';
      dlg.onclose = () => { ok.className = 'primary'; resolve(dlg.returnValue === 'ok'); };
      dlg.returnValue = '';
      dlg.showModal();
    });
  }
  function alertBox(msg) { const m = $('#main'); m.prepend(h('div', { class: 'errbox', role: 'alert', text: msg })); }

  // ---------- discard banner (preview by agent or user → human click with nonce) ----------
  function renderBanner() {
    const b = $('#banner');
    const p = S.status && S.status.pendingDiscards && S.status.pendingDiscards[0];
    if (!p) { b.hidden = true; b.replaceChildren(); return; }
    b.hidden = false;
    b.replaceChildren(
      h('b', { text: `Descarte pendente (${p.target.kind === 'case' ? 'caso inteiro' : 'artefato'}: ${p.target.label}) ` }), helpBtn('discard.preview'),
      h('p', null, `Solicitado por ${p.requestedBy}. Remove ${fmtN(p.fileCount)} arquivo(s) criados pelo produto, ${fmtB(p.totalBytes)}. `,
        p.originalsKept ? `${p.originalsKept} original(is) referenciado(s) por caminho não será(ão) tocado(s). ` : '',
        p.jobsToCancel.length ? `${p.jobsToCancel.length} análise(s) em andamento será(ão) cancelada(s).` : ''),
      h('details', null, h('summary', { text: 'Ver arquivos' }), h('ul', { class: 'mono' }, p.sample.map((x) => h('li', { text: x })), p.fileCount > p.sample.length ? h('li', { text: `… e mais ${p.fileCount - p.sample.length}` }) : null)),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'danger', onclick: () => confirmDiscard(p), text: 'Confirmar descarte' }),
        h('button', { type: 'button', onclick: async () => { await api('POST', C('discard/cancel'), { previewId: p.id }); render(); }, text: 'Cancelar' })));
  }
  async function confirmDiscard(p) {
    try {
      const { nonce } = await api('GET', C(`nonce?purpose=discard&ref=${encodeURIComponent(p.id)}`));
      const r = await api('POST', C('discard/confirm'), { previewId: p.id, nonce });
      say(`Descartado: ${fmtN(r.files)} arquivos, ${fmtB(r.bytes)}.`);
      if (r.discarded === 'case') { S.cases = await api('GET', '/api/cases'); S.caseId = S.cases[0] ? S.cases[0].id : null; renderCasePicker(); }
      render();
    } catch (e) { alertBox(e.message); }
  }
  async function requestDiscard(artifactId) {
    try { await api('POST', C('discard/preview'), artifactId ? { artifactId } : {}); render(); window.scrollTo(0, 0); } catch (e) { alertBox(e.message); }
  }

  // ---------- 1. Artefatos ----------
  async function vArtifacts() {
    const st = S.status;
    const fileIn = h('input', { type: 'file', multiple: true, class: 'sr', id: 'fileIn', onchange: (e) => upload([...e.target.files]) });
    const drop = h('div', { class: 'drop', tabindex: '0', role: 'button', 'aria-label': 'Anexar arquivos: solte aqui ou pressione Enter para escolher',
      onclick: () => fileIn.click(), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } },
      ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'),
      ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); upload([...e.dataTransfer.files]); } },
    h('b', { text: 'Solte os arquivos aqui ou clique para escolher' }), h('br'),
    'thread dumps (jstack, jcmd, kill -3), javacore, histogramas, GC log, NMT, heap dumps (.hprof, .phd). O tipo é detectado pelo conteúdo.', fileIn);
    const pathIn = h('input', { type: 'text', placeholder: 'C:\\dumps\\app\\heap.hprof ou /var/dumps/javacore.txt', size: 60, 'aria-label': 'Caminho do arquivo' });
    const addPath = async () => {
      if (!pathIn.value.trim()) return;
      try { say('Anexando…'); const a = await api('POST', C('artifacts'), { path: pathIn.value.trim() }); say(a.duplicate ? 'Este arquivo já estava no caso.' : `Anexado: ${a.label}`); pathIn.value = ''; render(); } catch (e) { alertBox(e.message); }
    };
    const rows = st.artifacts;
    const tbl = rows.length ? table({
      caption: 'Artefatos do caso', rowKey: (a) => a.id, selected: S.sel,
      cols: [
        { k: 'label', label: 'Artefato', help: 'art.label', render: (a) => h('span', null, a.label, h('br'), h('span', { class: 'muted mono', text: a.id })) },
        { k: 'type', label: 'Tipo detectado', help: 'art.type', render: (a) => TYPE_LABEL[a.type] || a.type },
        { k: 'size', label: 'Tamanho', help: 'art.size', num: true, render: (a) => fmtB(a.size) },
        { k: 'source', label: 'Origem', help: 'art.source', render: (a) => (a.source === 'path' ? h('span', { class: 'mono', title: a.path, text: 'caminho (original intocado)' }) : 'cópia enviada') },
        { k: 'status', label: 'Triagem', help: 'art.status', render: (a) => statusCell(a) },
        { k: 'deep', label: 'Aprofundar (MAT)', help: 'art.deep', render: (a) => deepCell(a) },
        { k: 'act', label: 'Ações', help: 'art.actions', render: (a) => h('div', { class: 'row' },
          ['hprof', 'phd'].includes(a.type) ? null : h('button', { type: 'button', onclick: () => analyze([a.id], 'triagem'), text: 'Reprocessar' }),
          h('button', { type: 'button', onclick: () => requestDiscard(a.id), text: 'Descartar…' })) },
      ], rows,
    }) : h('p', { class: 'empty', text: 'Nenhum artefato ainda.' });
    return [
      h('h2', null, '1 · Artefatos', helpBtn('step.artifacts')),
      h('p', { class: 'lead', text: 'Anexe os arquivos do problema. Formatos de texto passam pela triagem na hora; heap dumps precisam de "Aprofundar", usando o motor configurado, e podem levar minutos.' }),
      drop,
      h('div', { class: 'toolbar' }, field('Ou informe o caminho (dentro de uma pasta permitida)', 'art.path', pathIn), h('button', { type: 'button', onclick: addPath, text: 'Anexar por caminho' }),
        h('button', { type: 'button', class: 'link', onclick: () => go('settings'), text: `Pastas permitidas: ${S.settings && S.settings.allowedRoots.length ? S.settings.allowedRoots.length : 'nenhuma'}` })),
      h('h3', null, 'Arquivos do caso', helpBtn('art.table')), tbl,
      rows.length ? h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('overview'), text: 'Próximo: Visão geral →' })) : null,
      h('div', { id: 'pfBox' }),
    ];
  }
  function statusCell(a) {
    if (['hprof', 'phd'].includes(a.type)) return h('span', { class: 'muted', text: 'não se aplica' });
    if (a.status === 'error') return h('span', { class: 'lk-não-atribuível' }, h('b', { text: 'erro: ' }), a.error ? a.error.message : '');
    return h('span', { text: { ready: 'pronta', pending: 'processando…', added: 'anexado' }[a.status] || a.status });
  }
  function deepCell(a) {
    if (!['hprof', 'phd'].includes(a.type)) return h('span', { class: 'muted', text: 'não precisa' });
    const d = a.deep;
    if (d && ['queued', 'running', 'cancel_requested'].includes(d.state)) {
      return h('div', null, h('span', { text: { queued: 'na fila', running: 'executando', cancel_requested: 'cancelando…' }[d.state] }), d.progress && d.progress.phase ? h('div', { class: 'muted', text: d.progress.phase }) : null,
        d.state !== 'cancel_requested' ? h('button', { type: 'button', onclick: async () => { await api('POST', `/api/jobs/${encodeURIComponent(d.jobId)}/cancel`); render(); }, text: 'Cancelar' }) : null);
    }
    const lbl = d && d.state === 'done' ? 'Refazer' : 'Aprofundar';
    return h('div', null,
      d && d.state === 'done' ? h('div', { text: 'concluído' }) : null,
      d && d.state === 'failed' ? h('div', { class: 'lk-não-atribuível', text: `falhou: ${d.error ? d.error.message : ''}` }) : null,
      d && d.state === 'cancelled' ? h('div', { class: 'muted', text: 'cancelado' }) : null,
      h('button', { type: 'button', class: d && d.state === 'done' ? null : 'primary', onclick: () => analyze([a.id], 'aprofundar', d && d.state === 'done'), text: lbl }));
  }
  async function analyze(ids, level, force) {
    try {
      say('Analisando…');
      const r = await api('POST', C('analyze'), { artifactIds: ids, level, force: !!force });
      await render();
      const blocked = r.find((x) => x.status === 'blocked');
      if (blocked) showPreflight(blocked);
      else say('Análise solicitada.');
    } catch (e) { alertBox(e.message); }
  }
  function showPreflight(b) {
    const box = $('#pfBox');
    if (!box) return;
    const pf = b.preflight;
    box.replaceChildren(h('div', { class: 'errbox', role: 'alert' },
      h('h3', null, 'A análise profunda não começou', helpBtn('art.preflight')),
      h('p', { text: b.error.message }),
      b.error.code === 'engine_missing' ? h('p', { text: 'O motor de heap (imagem Docker com Eclipse MAT 1.17) ainda não foi instalado nesta extensão. Veja o README, seção "Motor de heap". A triagem de texto continua disponível.' }) : null,
      pf ? table({ caption: 'Preflight', rows: pf.checks, cols: [
        { k: 'label', label: 'Verificação', help: 'pf.check' },
        { k: 'need', label: 'Necessário', help: 'pf.need', num: true, render: (c) => fmtB(c.need) },
        { k: 'have', label: 'Disponível', help: 'pf.have', num: true, render: (c) => (c.have == null ? 'não medido' : fmtB(c.have)) },
        { k: 'ok', label: 'Resultado', help: 'pf.ok', render: (c) => (c.ok ? (c.advisory ? `ok — ${c.advisory}` : 'ok') : 'insuficiente') },
      ] }) : null,
      pf && pf.xmx ? h('p', null, lab(`Xmx do MAT: ${pf.xmx} (sugerido ${fmtB(pf.suggestedXmxBytes)})`, 'pf.xmx')) : null));
    box.scrollIntoView({ block: 'nearest' });
  }
  async function upload(files) {
    for (const f of files) {
      try {
        say(`Enviando ${f.name} (${fmtB(f.size)})…`);
        const a = await api('PUT', C(`upload?name=${encodeURIComponent(f.name)}`), undefined, f);
        say(`Anexado: ${a.label} (${TYPE_LABEL[a.type] || a.type})`);
      } catch (e) { alertBox(`${f.name}: ${e.message}`); }
    }
    render();
  }

  // ---------- 2. Visão geral ----------
  async function vOverview() {
    const o = await api('GET', C('overview'));
    const item = (x) => (typeof x === 'string' ? h('li', { text: x }) : h('li', null, x.text, ' ', h('button', { type: 'button', class: 'link', onclick: () => showFinding(x.findingId), text: 'ver evidência' })));
    const card = (cls, title, key, list, empty) => h('section', { class: `card ${cls}`, 'aria-label': title }, h('h3', null, title, helpBtn(key)), list.length ? h('ul', null, list.map(item)) : h('p', { class: 'muted', text: empty }));
    const prof = o.profile;
    const profSel = select([['', `automático (sugestão: ${prof.suggestions[0] ? prof.suggestions[0].label : 'genérico'})`], ...S.profiles.map((p) => [p.id, p.label + (p.validatedOn === 'synthetic' ? ' (validado só em sintético)' : '')])], prof.chosen || '',
      async (v) => { await api('POST', C('configure'), { profile: v || null }); render(); }, 'Perfil de plataforma');
    return [
      focusBox(),
      h('h2', null, '2 · Visão geral', helpBtn('step.overview')),
      h('p', { class: 'lead', text: 'O que os artefatos permitem afirmar, o que ainda está em aberto, o que eles não conseguem dizer e o próximo passo sugerido. Cada item leva à evidência.' }),
      h('div', { class: 'cards' },
        card('know', 'O que sabemos', 'ov.know', o.know, 'Nada ainda: anexe artefatos.'),
        card('dont', 'O que não sabemos', 'ov.dontKnow', o.dontKnow, 'Nenhuma hipótese aberta.'),
        card('cannot', 'O que estes artefatos não dizem', 'ov.cannot', o.cannot, 'Nenhuma limitação registrada.'),
        card('next', 'Próximo passo', 'ov.next', o.next, '—')),
      h('h3', null, 'Atalhos de investigação', helpBtn('ov.shortcuts')),
      h('p', null,
        h('button', { type: 'button', class: 'shortcut', onclick: () => { S.thr.filter = { locks: 'waits' }; S.thr.sort = 'state'; S.thr.order = 'asc'; S.thr.group = false; go('threads'); }, text: 'Travamento: quem espera lock' }),
        h('button', { type: 'button', class: 'shortcut', onclick: () => { S.thr.group = true; S.thr.filter = { hideIdle: true }; go('threads'); }, text: 'Stacks repetidas' }),
        h('button', { type: 'button', class: 'shortcut', onclick: () => { S.mem.filter = { growing: true }; S.mem.sort = 'deltaBytes'; S.mem.order = 'desc'; go('memory'); }, text: 'Crescimento de heap' }),
        h('span', { class: 'muted', text: ' Atalhos só aplicam filtros e ordem; a conclusão é sua.' })),
      h('h3', null, 'Perfil de plataforma', helpBtn('ov.profile')),
      h('div', { class: 'toolbar' }, field('Perfil usado na classificação das threads', 'ov.profileSelect', profSel)),
      prof.suggestions.length ? h('ul', null, prof.suggestions.slice(0, 3).map((p) => h('li', null, `${p.label} — pontuação ${p.score}${p.tie ? ' (empate)' : ''}: `, p.reasons.join('; ')))) : h('p', { class: 'muted', text: 'Sem sugestão (nenhum nome de thread reconhecido).' }),
      h('h3', null, 'Amostras de threads', helpBtn('ov.samples')),
      o.samples.length ? table({ caption: 'Amostras', rows: o.samples, rowKey: (x) => x.id, onRow: (x) => { S.thr.snapshotId = x.id; go('threads'); }, cols: [
        { k: 'label', label: 'Amostra', help: 'smp.label' },
        { k: 'vm', label: 'JVM', help: 'smp.vm' },
        { k: 'time', label: 'Momento', help: 'smp.time', render: (x) => x.time || 'não informado' },
        { k: 'threads', label: 'Threads', help: 'smp.threads', num: true, render: (x) => fmtN(x.threads) },
        { k: 'deadlocks', label: 'Deadlocks declarados', help: 'smp.deadlocks', num: true },
      ] }) : h('p', { class: 'muted', text: 'Nenhuma amostra de threads.' }),
      h('h3', null, 'Cobertura da análise', helpBtn('ov.coverage')),
      o.coverage.length ? table({ caption: 'Cobertura', rows: o.coverage, cols: [
        { k: 'label', label: 'Artefato', help: 'cov.label' },
        { k: 'typeLabel', label: 'Tipo', help: 'cov.type' },
        { k: 'adapterStatus', label: 'Suporte', help: 'cov.adapter', render: (c) => ({ supported: 'completo', partial: 'parcial', unavailable: 'indisponível' }[c.adapterStatus] || c.adapterStatus) },
        { k: 'status', label: 'Estado', help: 'cov.status', render: (c) => STATUS_PT[c.status] || c.status },
        { k: 'capabilities', label: 'O que este artefato informa', help: 'cov.caps', render: (c) => h('span', null, Object.entries(c.capabilities).map(([k, v]) => h('span', { class: 'chip', title: k, text: `${CAP_PT[k] || k}: ${{ supported: 'sim', partial: 'parcial', unavailable: 'não' }[v] || v}` }))) },
        { k: 'warnings', label: 'Avisos', help: 'cov.warnings', render: (c) => c.warnings.map((w) => WARN_PT[w] || w).join('; ') || '—' },
      ] }) : null,
      h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('threads'), text: 'Próximo: Threads →' })),
    ];
  }
  async function showFinding(id) { S.focusFinding = id; S.view = 'findings'; await render(); const el = document.querySelector(`[data-key="${CSS.escape(id)}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } }

  // ---------- samples selector ----------
  async function samples() { const o = await api('GET', C('overview')); return o.samples; }
  function sampleSelect(list, value, onchange) {
    return select(list.map((x) => [x.id, `${x.label}${x.time ? ' — ' + x.time : ''} (${x.threads} threads)`]), value, onchange, 'Amostra');
  }

  // ---------- 3. Threads ----------
  async function vThreads() {
    const smp = await samples();
    if (!smp.length) return [h('h2', null, '3 · Threads', helpBtn('step.threads')), h('p', { class: 'empty', text: 'Nenhuma amostra de threads: anexe um thread dump ou javacore.' })];
    const T = S.thr;
    const f = T.filter;
    const res = await api('POST', C('query'), { kind: T.group ? 'stacks' : 'threads', snapshotId: T.snapshotId || undefined, filter: { ...f, hideInternal: !f.showInternal }, sort: T.sort, order: T.order, page: T.page, pageSize: 100 });
    T.snapshotId = res.snapshotId;
    const upd = (patch) => { Object.assign(f, patch); T.page = 1; render(); };
    const q = searchInput(f.q, (v) => { f.q = v || undefined; T.page = 1; }, 'Buscar', 'nome, pool ou trecho de stack');
    const bar = h('div', { class: 'toolbar' },
      field('Amostra', 'thr.sample', sampleSelect(smp, T.snapshotId, (v) => { T.snapshotId = v; T.page = 1; render(); })),
      field('Buscar (inclui frames)', 'thr.search', q),
      field('Estado', 'thr.state', select([['', 'todos'], ...STATES.map((x) => [x, x])], f.state, (v) => upd({ state: v || undefined }), 'Estado')),
      field('Papel', 'thr.role', select([['', 'todos'], ...ROLES.map((x) => [x, x])], f.role, (v) => upd({ role: v || undefined }), 'Papel')),
      field('Locks', 'thr.locks', select([['', 'todas'], ['waits', 'esperando lock'], ['holds', 'detendo lock']], f.locks, (v) => upd({ locks: v || undefined }), 'Locks')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!f.hideIdle, onchange: (e) => upd({ hideIdle: e.target.checked }) }), 'ocultar ociosas', helpBtn('thr.hideIdle')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!f.showInternal, onchange: (e) => upd({ showInternal: e.target.checked }) }), 'mostrar internas da JVM', helpBtn('thr.internal')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: T.group, onchange: (e) => { T.group = e.target.checked; T.page = 1; render(); } }), 'agrupar por stack', helpBtn('thr.group')),
      f.pool ? h('span', { class: 'chip' }, `pool: ${f.pool} `, h('button', { type: 'button', class: 'link', 'aria-label': 'Remover filtro de pool', onclick: () => upd({ pool: undefined }), text: '×' })) : null);
    let body;
    if (T.group) {
      body = res.rows.length ? res.rows.map((g, i) => h('details', { class: 'card', open: i < 3 },
        h('summary', null, h('b', { text: `${g.count} thread(s) ` }), stChip(g.state), ' ', h('span', { class: 'mono', text: g.frames[0] || '(sem frames)' })),
        h('ol', { class: 'frames mono' }, g.frames.map((x) => h('li', { text: x }))),
        h('p', null, 'Threads: ', g.threads.map((t) => h('button', { type: 'button', class: 'link', onclick: () => openThread(t.id), text: t.name })).reduce((a, b) => (a.length ? [...a, ', ', b] : [b]), [])))) : h('p', { class: 'empty', text: 'Nenhum grupo com estes filtros.' });
    } else {
      body = res.rows.length ? table({
        caption: 'Threads', rows: res.rows, rowKey: (r) => r.id, selected: S.sel, sort: T.sort, order: T.order,
        onSort: (k) => { T.order = T.sort === k && T.order === 'asc' ? 'desc' : 'asc'; T.sort = k; render(); },
        onRow: (r) => { S.sel = r.id; openThread(r.id); for (const tr of document.querySelectorAll('tr.sel')) tr.classList.remove('sel'); const tr = document.querySelector(`tr[data-key="${CSS.escape(r.id)}"]`); if (tr) tr.classList.add('sel'); },
        cols: [
          { k: 'name', label: 'Thread', help: 'th.name', sortable: true, render: (r) => h('span', null, r.name, r.homonyms > 1 ? h('span', { class: 'chip', title: 'há threads com o mesmo nome', text: `homônima ×${r.homonyms}` }) : null, r.virtual ? h('span', { class: 'chip', text: 'virtual' }) : null) },
          { k: 'state', label: 'Estado', help: 'th.state', sortable: true, render: (r) => h('span', null, stChip(r.state), r.stateRaw ? h('span', { class: 'muted', text: ` (${r.stateRaw})` }) : null) },
          { k: 'role', label: 'Papel', help: 'th.role', sortable: true, render: (r) => h('span', { title: r.roleReason || '', text: r.role }) },
          { k: 'pool', label: 'Pool', help: 'th.pool', sortable: true, render: (r) => (r.pool ? xref(r.pool, 'Mostrar só as threads deste pool', () => upd({ pool: r.pool })) : '—') },
          { k: 'cpuMs', label: 'CPU acumulada', help: 'th.cpu', sortable: true, num: true, render: (r) => fmtMs(r.cpuMs) },
          { k: 'depth', label: 'Profundidade', help: 'th.depth', sortable: true, num: true },
          { k: 'holds', label: 'Locks detidos', help: 'th.holds', sortable: true, num: true },
          { k: 'waitsOn', label: 'Espera por', help: 'th.waitsOn', render: (r) => (r.waitsOn ? h('span', { class: 'mono' }, `${r.waitsOn.cls || '?'} `, lockLink(r.waitsOn.addr, `<${r.waitsOn.addr}>`, T.snapshotId)) : '') },
          { k: 'top', label: 'Topo da stack (frame em execução)', help: 'th.top', mono: true },
        ],
      }) : h('p', { class: 'empty', text: 'Nenhuma thread com estes filtros.' });
    }
    return [focusBox(), h('h2', null, '3 · Threads', helpBtn('step.threads')),
      h('p', { class: 'lead', text: 'Filtre, ordene e busque nas stacks. Clique numa thread para ver frames, locks e como ela aparece nas outras amostras.' }),
      bar, pager(res, (p) => { T.page = p; render(); }), body,
      h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('locks'), text: 'Próximo: Locks →' }))];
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
    return xref(name, 'Abrir o detalhe desta thread', () => (id ? openThread(id) : openThreadByName(name, snapshotId)));
  }
  async function openThreadByName(name, snapshotId) {
    try {
      const res = await api('POST', C('query'), { kind: 'threads', snapshotId: snapshotId || undefined, filter: { q: name, showInternal: true }, pageSize: 200 });
      const hit = res.rows.find((r) => r.name === name);
      if (hit) return openThread(hit.id);
      alertBox(`A thread "${name}" não aparece na amostra de threads ${res.snapshotLabel ? `"${res.snapshotLabel}"` : 'mais recente'}. Threads do heap dump só se ligam às amostras pelo nome; escolha outra amostra na vista Threads.`);
    } catch (e) { alertBox(e.message); }
  }
  function lockLink(addr, text, snapshotId) {
    if (!addr) return text || '—';
    return xref(text || addr, 'Ver este lock na vista Locks', () => applyFocus({ view: 'locks', filter: `addr:${addr}`, snapshotId: snapshotId || S.lk.snapshotId, selection: addr }, true), true);
  }
  function classLink(cls) {
    return xref(cls, 'Ver esta classe na tabela de classes (Memória)', () => applyFocus({ view: 'memory', filter: cls, selection: cls }, true), true);
  }
  function objectLink(label) {
    const addr = (/(0x[0-9a-f]+)\s*$/i.exec(label || '') || [])[1];
    if (!addr) return h('span', { class: 'mono', text: label || '—' });
    return xref(label, 'Ver este objeto no heap (Memória)', () => { S.mem.heapQ = addr; S.mem.domPage = 1; S.mem.objPage = 1; applyFocus({ view: 'memory', selection: addr }, true); }, true);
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
      h('span', { class: `badge lk-${String(l.state).replace(' ', '-')}`, title: l.reason || '', text: l.state }),
      l.frame ? h('div', { class: 'mono muted small', text: `frame: ${l.frame}` }) : null);
  }
  async function openThread(id, guided = false) {
    if (!guided) assistant.interrupt();
    S.sel = id;
    const request = ++drawerRequest;
    const d = $('#drawer');
    d.hidden = false;
    d.replaceChildren(h('p', { text: 'Carregando…' }));
    let t;
    try { t = await api('GET', C(`thread?id=${encodeURIComponent(id)}`)); } catch (e) { if (request === drawerRequest) d.replaceChildren(h('button', { type: 'button', onclick: closeDrawer, text: 'Fechar' }), h('div', { class: 'errbox', text: e.message })); return; }
    if (request !== drawerRequest) return;
    const frameList = h('ol', { class: 'frames mono', 'aria-label': 'Frames' }, t.frames.map((f) => h('li', { class: f.native ? null : (/^(java|javax|jdk|sun|com\.sun|jakarta|org\.jboss|org\.apache|org\.springframework|io\.netty|com\.ibm)\./.test(f.cls || '') ? null : 'app') },
      f.text, f.locked.map((l) => h('span', { class: 'lockinfo' }, `↳ detém o monitor ${l.cls || '?'} `, lockLink(l.addr, `<${l.addr}>`, t.snapshotId))))));
    const revealBtn = h('button', { type: 'button', onclick: async () => {
      if (!await confirmDlg('Revelar valores originais?', [h('p', { text: 'Mostra o nome e os frames sem mascaramento, só neste navegador. Nada é salvo nem enviado ao agente. O ato fica registrado no log do caso.' })], 'Revelar')) return;
      try {
        const { nonce } = await api('GET', C(`nonce?purpose=reveal&ref=${encodeURIComponent(id)}`));
        const r = await api('POST', C('reveal'), { threadId: id, nonce });
        d.querySelector('h2').textContent = r.name;
        frameList.replaceChildren(...r.frames.map((x) => h('li', { text: x })));
        revealBtn.disabled = true;
      } catch (e) { alertBox(e.message); }
    }, text: 'Revelar valores' });
    d.replaceChildren(
      h('div', { class: 'row drawer-head' }, h('h2', { text: t.name, tabindex: '-1' }), h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'iconbtn', onclick: closeDrawer, 'aria-label': 'Fechar detalhe (Esc)', title: 'Fechar (Esc)', text: '✕' })),
      h('dl', { class: 'grid2' },
        h('dt', null, 'Estado', helpBtn('th.state')), h('dd', null, stChip(t.state), t.stateRaw ? ` (${t.stateRaw})` : ''),
        h('dt', null, 'Papel', helpBtn('th.role')), h('dd', { text: `${t.role} — ${t.roleReason || ''}` }),
        h('dt', null, 'Pool', helpBtn('th.pool')), h('dd', { text: t.pool || '—' }),
        h('dt', null, 'CPU acumulada', helpBtn('th.cpu')), h('dd', { text: fmtMs(t.cpuMs) }),
        h('dt', null, 'Alocado desde o GC', helpBtn('th.alloc')), h('dd', { text: t.allocBytesSinceGc == null ? 'não informado' : fmtB(t.allocBytesSinceGc) }),
        h('dt', null, 'Espera por', helpBtn('th.waitsOn')), h('dd', { class: 'mono' }, (() => {
          const [pre, o] = t.waitingToLock ? ['monitor', t.waitingToLock] : t.parkedOn ? ['estacionada em', t.parkedOn] : t.waitingOn ? ['wait() em', t.waitingOn] : [];
          return o ? [`${pre} ${o.cls || '?'} `, lockLink(o.addr, `<${o.addr}>`, t.snapshotId)] : '—';
        })(),
          t.waitsOn && t.waitsOn.holderId ? h('div', null, 'detido por ', h('button', { type: 'button', class: 'link', onclick: () => openThread(t.waitsOn.holderId), text: 'abrir a thread detentora' })) : null),
        h('dt', null, 'Sincronizadores detidos', helpBtn('th.ownable')), h('dd', { class: 'mono' }, t.ownable.length ? t.ownable.map((o, i) => [i ? ', ' : '', `${o.cls || '?'} `, lockLink(o.addr, `<${o.addr}>`, t.snapshotId), o.inferred ? ' (inferido)' : '']) : '—')),
      h('h3', null, 'Código envolvido (frames observados)', helpBtn('th.frames')),
      h('p', { class: 'muted', text: 'Em negrito: frames fora de pacotes de JDK/servidor/framework conhecidos — em geral o código da aplicação.' }),
      frameList, h('p', null, revealBtn, helpBtn('th.reveal')),
      h('h3', null, 'Elos', helpBtn('th.links')),
      t.links.length ? h('ul', null, t.links.map((l) => h('li', null, h('b', { text: l.label }), ' → ', linkTarget(l, t.snapshotId), ' ', h('span', { class: `badge lk-${String(l.state).replace(' ', '-')}`, text: l.state }), l.frame ? h('div', { class: 'mono muted', text: `frame: ${l.frame}` }) : null, l.reason ? h('div', { class: 'muted', text: l.reason }) : null))) : h('p', { class: 'muted', text: 'Nenhum elo registrado para esta thread.' }),
      h('h3', null, 'Nas outras amostras', helpBtn('th.across')),
      table({ caption: 'A mesma thread nas amostras', rows: t.acrossSamples, onRow: (x) => x.threadId && openThread(x.threadId), rowKey: (x) => x.threadId, cols: [
        { k: 'label', label: 'Amostra', help: 'smp.label' },
        { k: 'state', label: 'Estado', help: 'th.state', render: (x) => (x.present ? stChip(x.state) : h('span', { class: 'muted', text: 'ausente' })) },
        { k: 'cpuMs', label: 'CPU', help: 'th.cpu', num: true, render: (x) => fmtMs(x.cpuMs) },
        { k: 'top', label: 'Topo', help: 'th.top', mono: true },
      ] }));
    softBreaks(d); resizable(d);
    d.querySelector('h2').focus?.();
  }

  // ---------- 4. Locks ----------
  async function vLocks() {
    const smp = (await samples()).filter((x) => x.capabilities && x.capabilities.monitors !== 'unavailable');
    if (!smp.length) return [h('h2', null, '4 · Locks', helpBtn('step.locks')), h('p', { class: 'empty', text: 'Nenhuma amostra com informação de locks.' })];
    const L = S.lk;
    const [g, res] = await Promise.all([api('GET', C(`lockgraph?snapshotId=${encodeURIComponent(L.snapshotId || '')}`)), api('POST', C('query'), { kind: 'locks', snapshotId: L.snapshotId || undefined, filter: L.filter, page: L.page, pageSize: 100 })]);
    L.snapshotId = res.snapshotId;
    const setFilter = (key, value) => { L.filter[key] = value || undefined; L.page = 1; };
    const columnSearch = (key, title) => {
      const el = searchInput(L.filter[key], (v) => setFilter(key, v), `Filtrar ${title}`);
      el.className = 'column-filter';
      return el;
    };
    const columnSelect = (key, title, opts) => {
      const el = select([['', 'todos'], ...opts], L.filter[key], (v) => { setFilter(key, v); render(); }, `Filtrar ${title}`);
      el.className = 'column-filter';
      return el;
    };
    const cyc = res.cycles.length ? h('div', { class: 'errbox' }, h('b', null, 'Ciclos de espera', helpBtn('lk.cycles')), h('ul', null, res.cycles.map((c) => h('li', null, h('span', { class: 'badge', text: c.declared ? 'deadlock declarado pela JVM' : 'ciclo inferido' }), ' ', c.threads.map((t, i) => [i ? ' → ' : '', threadLink(t.name, t.id)]), ' → (volta ao início)')))): h('p', { class: 'muted' }, 'Nenhum ciclo de espera nesta amostra.', helpBtn('lk.cycles'));
    return [focusBox(), h('h2', null, '4 · Locks', helpBtn('step.locks')),
      h('p', { class: 'lead', text: 'Quem detém cada lock e quem espera por ele. No grafo, threads ficam à esquerda e locks à direita; clique numa thread para ver o código envolvido.' }),
      h('div', { class: 'toolbar' }, field('Amostra', 'thr.sample', sampleSelect(smp, L.snapshotId, (v) => { L.snapshotId = v; L.page = 1; render(); })),
        h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!L.filter.includeFree, onchange: (e) => { L.filter.includeFree = e.target.checked; L.page = 1; render(); } }), 'incluir livres na tabela')),
      cyc, lockGraph(g),
      h('h3', null, 'Tabela de locks', helpBtn('lk.table')),
      table({ caption: 'Locks', rows: res.rows, rowKey: (m) => m.addr, selected: S.sel, cols: [
        { k: 'cls', label: 'Classe do lock', help: 'lk.cls', mono: true, filter: columnSearch('cls', 'classe do lock') },
        { k: 'addr', label: 'Endereço', help: 'lk.addr', mono: true, filter: columnSearch('addr', 'endereço do lock') },
        { k: 'kind', label: 'Tipo', help: 'lk.kind', filter: columnSelect('kind', 'tipo do lock', [['monitor', 'monitor'], ['synchronizer', 'sincronizador j.u.c']]), render: (m) => (m.kind === 'monitor' ? 'monitor (synchronized)' : 'sincronizador j.u.c') },
        { k: 'status', label: 'Situação', help: 'lk.status', filter: columnSelect('status', 'situação do lock', ['disputado', 'informação insuficiente', 'em wait()', 'detido', 'estacionadas sem detentora conhecida', 'livre'].map((v) => [v, v])) },
        { k: 'holders', label: 'Detentora', help: 'lk.holders', filter: columnSearch('holders', 'detentora'), render: (m) => threadLinks(m.holders) },
        { k: 'waiters', label: 'Tentando adquirir', help: 'lk.waiters', filter: columnSearch('waiters', 'tentando adquirir'), render: (m) => threadLinks(m.waiters) },
        { k: 'parked', label: 'Estacionadas', help: 'lk.parked', filter: columnSearch('parked', 'estacionadas'), render: (m) => threadLinks(m.parked) },
        { k: 'inWait', label: 'Em wait()', help: 'lk.inWait', filter: columnSearch('inWait', 'em wait()'), render: (m) => threadLinks(m.inWait) },
      ] }),
      !res.total ? h('p', { class: 'muted', text: 'Nenhum lock corresponde aos filtros da tabela.' }) : null,
      pager(res, (p) => { L.page = p; render(); }),
      h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('memory'), text: 'Próximo: Memória →' }))];
  }
  function threadLinks(list) {
    if (!list.length) return '—';
    const shown = list.slice(0, 8).map((t) => threadLink(t.name, t.id));
    return h('span', null, shown.reduce((a, b) => (a.length ? [...a, ', ', b] : [b]), []), list.length > 8 ? ` e mais ${list.length - 8}` : '');
  }
  function lockGraph(g) {
    if (!g || !g.monitors.length) return h('p', { class: 'muted', text: 'Nada para desenhar: nenhum lock com disputa ou detentora.' });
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
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W * L.zoom, height: H * L.zoom, role: 'img', 'aria-label': `Grafo de locks: ${threads.length} threads e ${mons.length} locks` });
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
      const gEl = s('g', { class: `node-t${t.inCycle ? ' cycle' : ''}`, tabindex: '0', role: 'button', 'aria-label': `Thread ${t.name}, ${t.state}${t.inCycle ? ', em ciclo de espera' : ''}`, transform: `translate(${tx},${ty.get(t.id)})` },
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
    const legend = h('div', { class: 'legend' }, Object.entries(LINK_COLOR).map(([k, c]) => h('button', { type: 'button', 'aria-pressed': String(!L.hidden.includes(k)), onclick: () => { L.hidden = L.hidden.includes(k) ? L.hidden.filter((v) => v !== k) : [...L.hidden, k]; render(); } }, h('i', { style: `background:${c}` }), { tenta_adquirir: 'tenta adquirir', estacionada_em: 'estacionada em', liberou_em_wait: 'liberou em wait()', possui_monitor: 'detém o monitor', possui_sincronizador: 'detém o sincronizador (tracejado)' }[k])), h('span', null, 'Borda vermelha: thread em ciclo de espera'), helpBtn('lk.graph'));
    const info = h('p', { class: 'muted', role: 'status', text: `Exibindo ${threads.length}/${g.threads.length} threads, ${mons.length}/${g.monitors.length} locks e ${shownEdges}/${g.edges.length} conexões. ${g.edges.length - edges.length} conexões ocultas pela legenda; ${edges.length - shownEdges} fora do limite. Ciclos e locks disputados têm prioridade. Filtros da tabela não alteram o grafo.` });
    const controls = h('div', { class: 'graph-controls' }, h('div', { class: 'toolbar' },
      field('Limite por tipo de nó', 'lk.graph', select([[80, '80'], [200, '200'], [500, '500'], [0, 'todos (pode ficar lento)']], L.limit, (v) => { L.limit = Number(v); render(); }, 'Limite de nós')),
      ...zoomControls(L, layout)),
      legend, info);
    return h('div', { class: 'xp-src lock-layout', 'data-xp-title': 'Grafo de locks', 'data-guide': 'lock-graph' }, controls, box);
  }
  function zoomControls(state, update) {
    const label = h('output', { 'aria-label': 'Zoom', text: `${Math.round(state.zoom * 100)}%` });
    const change = (v) => { state.zoom = Math.max(0.3, Math.min(2, Math.round(v * 10) / 10)); label.textContent = `${Math.round(state.zoom * 100)}%`; update(); };
    return [h('button', { type: 'button', 'aria-label': 'Diminuir zoom', onclick: () => change(state.zoom - 0.1), text: '−' }), label,
      h('button', { type: 'button', 'aria-label': 'Aumentar zoom', onclick: () => change(state.zoom + 0.1), text: '+' }),
      h('button', { type: 'button', onclick: () => change(state === S.lk ? 0.8 : 1), text: 'Restaurar zoom' })];
  }

  // ---------- 5. Memória ----------
  async function vMemory() {
    const M = S.mem;
    const [cls, heap] = await Promise.all([api('POST', C('query'), { kind: 'classes', filter: M.filter, sort: M.sort, order: M.order, page: M.page, pageSize: 50 }), api('GET', C('heap'))]);
    const out = [focusBox(), h('h2', null, '5 · Memória', helpBtn('step.memory')),
      h('p', { class: 'lead', text: 'Quais classes ocupam mais memória, o que cresce entre amostras e — com heap dump analisado pelo MAT — quais objetos retêm memória e a partir de qual thread e frame eles são alcançados.' })];
    if (!cls.rows.length && !cls.total && !M.filter.q && !M.filter.package) out.push(h('p', { class: 'empty', text: cls.note || 'Sem dados de memória: anexe histogramas ou um heap dump.' }));
    else {
      const upd = (p) => { Object.assign(M.filter, p); M.page = 1; render(); };
      const max = Math.max(1, ...cls.rows.map((r) => r.bytes || 0));
      out.push(h('h3', null, 'Classes', helpBtn('mem.classes')), h('p', { class: 'muted', text: `Fonte: ${cls.source}. Total raso: ${fmtB(cls.totalBytes)}.${cls.compare ? ` Comparação entre ${cls.compare.samples.length} histogramas: variação total ${fmtB(cls.compare.deltaTotalBytes)}.` : ''}` }),
        h('div', { class: 'toolbar' },
          field('Classe contém', 'mem.q', searchInput(M.filter.q, (v) => { M.filter.q = v || undefined; M.page = 1; }, 'Filtrar classe')),
          field('Pacote começa com', 'mem.package', searchInput(M.filter.package, (v) => { M.filter.package = v || undefined; M.page = 1; }, 'Pacote', 'com.empresa.')),
          cls.compare ? h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: !!M.filter.growing, onchange: (e) => upd({ growing: e.target.checked || undefined }) }), 'só as que crescem em todas as amostras', helpBtn('mem.growing')) : null),
        table({ caption: 'Classes', rows: cls.rows, rowKey: (r) => r.cls, selected: S.sel, sort: M.sort, order: M.order,
          onSort: (k) => { M.order = M.sort === k && M.order === 'desc' ? 'asc' : 'desc'; M.sort = k; render(); },
          cols: [
            { k: 'cls', label: 'Classe', help: 'mem.cls', sortable: true, mono: true },
            { k: 'instances', label: 'Instâncias', help: 'mem.instances', sortable: true, num: true, render: (r) => fmtN(r.instances) },
            { k: 'bytes', label: 'Bytes rasos', help: 'mem.shallow', sortable: true, num: true, render: (r) => fmtB(r.bytes) },
            { k: 'bar', label: 'Proporção', help: 'mem.bar', render: (r) => h('div', { class: 'barcell' }, h('div', { class: 'bar', style: `width:${Math.max(1, Math.round(((r.bytes || 0) / max) * 100))}%` })) },
            { k: 'retained', label: 'Retido (aprox.)', help: 'mem.retained', sortable: true, num: true, render: (r) => (r.retained == null ? 'n/d' : fmtB(r.retained)) },
            ...(cls.compare ? [
              { k: 'deltaBytes', label: 'Δ bytes', help: 'mem.delta', sortable: true, num: true, render: (r) => fmtB(r.deltaBytes) },
              { k: 'deltaInstances', label: 'Δ instâncias', help: 'mem.deltaInst', num: true, render: (r) => fmtN(r.deltaInstances) },
              { k: 'monotonic', label: 'Cresce sempre', help: 'mem.monotonic', render: (r) => (r.monotonic ? 'sim' : 'não') }] : []),
          ] }),
        pager(cls, (p) => { M.page = p; render(); }));
    }
    if (heap) out.push(...await heapSection(heap));
    else out.push(h('div', { class: 'infobox' }, h('b', { text: 'Sem heap dump analisado. ' }), 'Para ver retido, dominadores e a ligação "da memória ao código", anexe um .hprof e use ', h('button', { type: 'button', class: 'link', onclick: () => go('artifacts'), text: 'Aprofundar' }), '. Sem isso, nenhum objeto é ligado a threads.', helpBtn('mem.noHeap')));
    out.push(h('p', null, h('button', { type: 'button', class: 'primary', onclick: () => go('findings'), text: 'Próximo: Achados →' })));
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
        h('dt', null, 'Heap usado', helpBtn('mem.used')), h('dd', { text: fmtB(hp.summary.usedBytes) }),
        h('dt', null, 'Objetos', helpBtn('mem.objects')), h('dd', { text: fmtN(hp.summary.objects) }),
        h('dt', null, 'Classes', helpBtn('mem.classCount')), h('dd', { text: fmtN(hp.summary.classes) }),
        h('dt', null, 'Motor', helpBtn('mem.engine')), h('dd', { text: `${hp.engine} (${hp.format})${hp.durationMs ? ` em ${fmtMs(hp.durationMs)}` : ''}` }))];
    for (const w of hp.warnings || []) out.push(h('div', { class: 'warnbox', text: w.text }));
    if (hp.limits && hp.limits.length) out.push(h('details', null, h('summary', null, 'Limites desta análise', helpBtn('mem.limits')), h('ul', null, hp.limits.map((l) => h('li', { text: l })))));
    if (hp.capabilities && hp.capabilities.retained === 'unavailable') return out;
    // Dominadores e objetos entram já carregados (a vista é trocada de uma vez, sem caixas "Carregando…" que
    // encolhem a página). Trocar de página recarrega só a tabela, mantendo a altura enquanto chega a resposta.
    const domQ = () => api('POST', C('query'), { kind: 'dominators', page: M.domPage, pageSize: 25, filter: M.heapQ ? { q: M.heapQ } : {} });
    const objQ = () => api('POST', C('query'), { kind: 'objects', page: M.objPage, pageSize: 50, filter: M.heapQ ? { q: M.heapQ } : {} });
    const domView = (dom) => [h('h3', null, 'Maiores retentores (dominadores)', helpBtn('mem.dominators')),
      table({ caption: 'Dominadores', rows: dom.rows, rowKey: (d) => d.address, selected: S.sel, cols: [
        { k: 'label', label: 'Objeto', help: 'dom.label', mono: true, render: (d) => (d.isClass ? h('span', null, d.label, h('span', { class: 'chip', text: 'classe (campo estático)' })) : d.label) },
        { k: 'cls', label: 'Classe', help: 'mem.cls', render: (d) => (d.cls ? classLink(d.cls) : '—') },
        { k: 'retained', label: 'Retido', help: 'dom.retained', num: true, render: (d) => fmtB(d.retained) },
        { k: 'pct', label: '% do heap', help: 'dom.pct', num: true, render: (d) => (d.pct == null ? '—' : d.pct.toFixed(1) + '%') },
        { k: 'thread', label: 'Thread ligada', help: 'dom.thread', render: (d) => (d.thread ? threadLink(d.thread) : d.isClass ? h('span', { class: 'muted', text: 'não atribuível (estático)' }) : h('span', { class: 'muted', text: 'não atribuível' })) },
        { k: 'links', label: 'Elo', help: 'dom.link', render: (d) => (d.links.length ? h('div', { class: 'linklist' }, d.links.map((l) => linkLine(l, { showTo: false }))) : '—') },
      ] }), pager(dom, (p) => { M.domPage = p; reloadBox('domBox', domQ, domView); }, 'Paginação dos dominadores')];
    const objView = (obj) => [h('h3', null, 'Da memória ao código: objetos referenciados por frames', helpBtn('mem.fromMemToCode')),
      h('p', { class: 'muted', text: '"retido por esta thread" só aparece quando o MAT prova que a thread domina o objeto. "referenciado por frame" indica que um frame da stack aponta para o objeto, sem provar que o libera sozinho.' }),
      obj.rows.length ? table({ caption: 'Objetos por thread e frame', rows: obj.rows, rowKey: (r) => `${r.address}|${r.thread}|${r.frameIndex}`, cols: [
        { k: 'thread', label: 'Thread', help: 'obj.thread', render: (r) => threadLink(r.thread) },
        { k: 'frame', label: 'Frame (código envolvido)', help: 'obj.frame', mono: true },
        { k: 'cls', label: 'Classe do objeto', help: 'obj.cls', render: (r) => (r.cls ? classLink(r.cls) : '—') },
        { k: 'address', label: 'Endereço', help: 'obj.addr', mono: true, render: (r) => r.address || '—' },
        { k: 'retained', label: 'Retido', help: 'obj.retained', num: true, render: (r) => fmtB(r.retained) },
        { k: 'link', label: 'Elo', help: 'obj.link', render: (r) => h('span', { class: 'badge lk-demonstrado', text: r.link }) },
        { k: 'sharedWith', label: 'Outras threads apontam', help: 'obj.shared', num: true, render: (r) => (r.sharedWith ? `+${r.sharedWith}` : '0') },
      ] }) : h('p', { class: 'muted', text: M.heapQ ? 'Nenhum objeto local de thread corresponde à busca.' : 'Nenhum objeto local de thread medido.' }),
      pager(obj, (p) => { M.objPage = p; reloadBox('objBox', objQ, objView); }, 'Paginação dos objetos por thread')];
    const [dom, obj] = await Promise.all([domQ(), objQ()]);
    const setQ = (v) => { M.heapQ = v || undefined; M.domPage = 1; M.objPage = 1; };
    out.push(h('div', { class: 'toolbar', 'data-guide': 'heap-search' },
      field('Buscar no heap', 'mem.heapQ', searchInput(M.heapQ, setQ, 'Buscar no heap', '0x… ou nome de classe')),
      M.heapQ ? h('button', { type: 'button', onclick: () => { setQ(''); render(); }, text: 'Limpar busca' }) : null));
    out.push(h('div', { id: 'domBox' }, domView(dom)), h('div', { id: 'objBox' }, objView(obj)));
    if (hp.suspects && hp.suspects.length) {
      out.push(h('h3', null, 'Suspeitos de vazamento (MAT)', helpBtn('mem.suspects')),
        ...hp.suspects.map((x) => h('details', { class: 'card' }, h('summary', { text: x.title }), h('pre', { class: 'text', text: x.description || '' }), x.path ? h('div', null, h('b', null, 'Caminho mais curto até a raiz ', helpBtn('mem.path')), h('pre', { class: 'text', text: x.path })) : null, x.accumulated ? h('div', null, h('b', { text: 'Objetos acumulados' }), h('pre', { class: 'text', text: x.accumulated })) : null)));
    }
    return out;
  }

  // ---------- 6. Achados ----------
  async function vFindings() {
    const res = await api('POST', C('query'), { kind: 'findings', filter: { status: S.fd.status || undefined, includeDiscarded: S.fd.status === 'descartado' }, pageSize: 500 });
    const card = (f) => h('article', { class: `finding${S.focusFinding === f.id ? ' hl' : ''}`, tabindex: '-1', 'data-key': f.id, 'aria-label': f.claim },
      h('div', { class: 'row' }, h('span', { class: `badge b-${f.status}`, text: f.status }), helpBtn('fd.status'), h('b', { text: f.claim }), h('span', { class: 'spacer' }), h('span', { class: 'muted', text: f.author })),
      h('dl', null,
        h('dt', null, 'Elos', helpBtn('fd.links')), h('dd', null, f.links.length ? f.links.map((l) => linkLine(l, { snapshotId: (f.focus && f.focus.snapshotId) || undefined })) : '—'),
        h('dt', null, 'Evidências', helpBtn('fd.evidence')), h('dd', null, f.evidence.map((e) => h('div', null, `${e.kind}: `, evidenceRef(e), e.note ? ` — ${e.note}` : ''))),
        h('dt', null, 'Procurado e não encontrado', helpBtn('fd.searched')), h('dd', { text: f.searchedNotFound.join('; ') || '—' }),
        h('dt', null, 'O que mostraria que está errado', helpBtn('fd.falsifier')), h('dd', { text: f.falsifier }),
        h('dt', null, 'Limites', helpBtn('fd.limits')), h('dd', { text: f.limits.join('; ') }),
        h('dt', null, 'Próximo passo', helpBtn('fd.next')), h('dd', { text: f.nextStep })),
      h('div', { class: 'row' },
        f.focus ? h('button', { type: 'button', class: 'primary', onclick: () => applyFocus({ ...f.focus, findingId: f.id }, true), text: 'Ver evidência' }) : null,
        h('span', { class: 'muted', text: 'Revisar:' }),
        ['confirmado', 'hipótese', 'descartado'].filter((x) => x !== f.status).map((x) => h('button', { type: 'button', onclick: async () => {
          try { await api('POST', C(`findings/${encodeURIComponent(f.id)}/review`), { status: x }); render(); } catch (e) { alertBox(e.message); }
        }, text: { confirmado: 'Confirmar', 'hipótese': 'Voltar a hipótese', descartado: 'Descartar' }[x] })), helpBtn('fd.review')));
    return [focusBox(), h('h2', null, '6 · Achados', helpBtn('step.findings')),
      h('p', { class: 'lead', text: 'Afirmações com evidência, criadas pelas regras do produto, pelo agente ou por você. Toda afirmação diz o que foi procurado e não achado, o que a refutaria e seus limites.' }),
      h('div', { class: 'toolbar' }, field('Situação', 'fd.statusFilter', select([['', 'ativos'], ['observação', 'observação'], ['hipótese', 'hipótese'], ['confirmado', 'confirmado'], ['descartado', 'descartado']], S.fd.status, (v) => { S.fd.status = v; render(); }, 'Situação')),
        h('button', { type: 'button', onclick: addFindingForm, text: 'Registrar achado' }),
        h('button', { type: 'button', onclick: exportEv, text: 'Exportar pacote de evidências' }), helpBtn('fd.export')),
      res.rows.length ? res.rows.map(card) : h('p', { class: 'empty', text: 'Nenhum achado com este filtro.' })];
  }
  async function addFindingForm() {
    const r = await prompt('Registrar achado', [['claim', 'Afirmação (o que foi observado)', 'text', ''], ['status', 'Situação: observação | hipótese', 'text', 'hipótese'], ['ref', 'Evidência (ex.: nome da thread, classe, endereço do lock)', 'text', ''], ['searched', 'Procurado e não encontrado (separe por ;)', 'text', ''], ['falsifier', 'O que mostraria que está errado', 'text', ''], ['limits', 'Limites (separe por ;)', 'text', ''], ['nextStep', 'Próximo passo', 'text', '']]);
    if (!r) return;
    const split = (v) => (v ? v.split(';').map((x) => x.trim()).filter(Boolean) : []);
    try {
      await api('POST', C('findings'), { claim: r.claim, status: r.status || 'hipótese', links: [], evidence: [{ kind: 'artifact', ref: r.ref || 'caso' }], searchedNotFound: split(r.searched), falsifier: r.falsifier, limits: split(r.limits), nextStep: r.nextStep });
      render();
    } catch (e) { alertBox(e.message); }
  }
  async function exportEv() {
    try { const r = await api('POST', C('export')); await confirmDlg('Pacote de evidências gerado', [h('p', { text: 'Arquivos (valores mascarados):' }), h('p', { class: 'mono', text: r.markdownPath }), h('p', { class: 'mono', text: r.jsonPath }), h('pre', { class: 'text', text: r.markdown })], 'OK'); } catch (e) { alertBox(e.message); }
  }

  // ---------- Matriz ----------
  async function vMatrix() {
    const mx = await api('GET', C('matrix'));
    const M = S.mx; const f = M.filter;
    const head = [h('h2', null, 'Matriz thread × amostra', helpBtn('step.matrix')), h('p', { class: 'lead', text: 'Cada linha é uma thread, cada coluna uma amostra no tempo. A cor é o estado; o texto ao passar o mouse mostra o topo da stack. Linhas com a mesma cor e o mesmo topo em todas as colunas indicam stack repetida.' })];
    if (!mx.columns.length) return [...head, h('p', { class: 'empty', text: 'Precisa de ao menos uma amostra de threads.' })];
    const states = [...new Set(mx.rows.flatMap((r) => r.cells.filter(Boolean).map((c) => c.state)))].sort();
    const filtered = mx.rows.filter((r) => (!f.q || `${r.name} ${r.pool || ''} ${r.cells.filter(Boolean).map((c) => c.top || '').join(' ')}`.toLowerCase().includes(f.q.toLowerCase()))
      && (!f.pool || (r.pool || '').toLowerCase().includes(f.pool.toLowerCase()))
      && (!f.same || (f.same === 'same' ? r.sameStack : !r.sameStack))
      && r.cells.some((c) => c && !M.hidden.includes(c.state)));
    const rows = filtered.slice(0, M.limit || undefined);
    const legend = h('div', { class: 'legend' }, states.map((k) => h('button', { type: 'button', 'aria-pressed': String(!M.hidden.includes(k)), onclick: () => { M.hidden = M.hidden.includes(k) ? M.hidden.filter((v) => v !== k) : [...M.hidden, k]; render(); } }, h('i', { style: `background:${STATE_COLOR[k] || 'var(--st-other)'};height:10px` }), k)), h('span', { text: 'vazio: ausente na amostra; células esmaecidas: estado desativado' }));
    const tbl = h('table', { class: 'matrix' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Thread', helpBtn('mx.thread')), mx.columns.map((x) => h('th', { scope: 'col', title: x.label }, x.time || x.label, helpBtn('mx.sample'))), h('th', { scope: 'col' }, 'Mesma stack', helpBtn('mx.same')))),
      h('tbody', null, rows.map((r) => h('tr', { class: S.sel === r.key ? 'sel' : null, 'data-key': r.key }, h('th', { scope: 'row', class: 'mono', style: 'position:static' }, r.name),
        r.cells.map((c) => h('td', null, c ? h('button', { type: 'button', class: 'cell', 'data-thread-id': c.threadId, 'aria-label': `${r.name}: ${c.state}; ${c.top || ''}`, title: `${c.state}\n${c.top || ''}${c.cpuMs != null ? `\nCPU ${fmtMs(c.cpuMs)}` : ''}`, style: `background:${STATE_COLOR[c.state] || 'var(--st-other)'};opacity:${M.hidden.includes(c.state) ? 0.2 : 1}`, onclick: () => openThread(c.threadId) }) : h('span', { class: 'cell', 'aria-label': 'ausente' }))),
        h('td', { text: r.sameStack ? 'sim' : '' })))));
    tbl.style.zoom = M.zoom;
    const controls = h('div', { class: 'matrix-controls' }, h('div', { class: 'toolbar' },
      field('Buscar thread ou frame', 'thr.search', searchInput(f.q, (v) => { f.q = v; }, 'Buscar na matriz')),
      field('Pool contém', 'th.pool', searchInput(f.pool, (v) => { f.pool = v; }, 'Filtrar pool na matriz')),
      field('Mesma stack', 'mx.same', select([['', 'todas'], ['same', 'sim'], ['different', 'não']], f.same, (v) => { f.same = v; render(); }, 'Filtrar mesma stack')),
      field('Limite de threads', 'step.matrix', select([[100, '100'], [400, '400'], [1000, '1000'], [0, 'todas (pode ficar lento)']], M.limit, (v) => { M.limit = Number(v); render(); }, 'Limite de threads na matriz')),
      ...zoomControls(M, () => { tbl.style.zoom = M.zoom; })), legend,
      h('p', { class: 'muted', role: 'status', text: `Exibindo ${rows.length} de ${filtered.length} threads após os filtros (${mx.total} no caso). ${filtered.length - rows.length} fora do limite. Threads internas e ociosas por último.` }));
    return [focusBox(), ...head, h('div', { class: 'xp-src', 'data-xp-title': 'Matriz thread × amostra', 'data-guide': 'matrix' }, controls, tbl)];
  }

  // ---------- Flame graph ----------
  async function vFlame() {
    const smp = await samples();
    const F = S.flame;
    const head = [h('h2', null, 'Flame graph', helpBtn('step.flame')), h('p', { class: 'lead', text: 'Agrega as stacks de todas as threads da amostra. Largura = número de threads passando por aquele frame. Top-down parte da base da stack (quem chamou); bottom-up parte do frame em execução.' })];
    if (!smp.length) return [...head, h('p', { class: 'empty', text: 'Precisa de uma amostra de threads.' })];
    const fl = await api('GET', C(`flame?snapshotId=${encodeURIComponent(F.snapshotId || '')}&mode=${F.mode}&includeIdle=${F.includeIdle ? '1' : '0'}`));
    F.snapshotId = fl.snapshotId;
    const bar = h('div', { class: 'toolbar' }, field('Amostra', 'thr.sample', sampleSelect(smp, F.snapshotId, (v) => { F.snapshotId = v; F.zoom = null; render(); })),
      field('Direção', 'fl.mode', select([['top-down', 'top-down (chamadores → chamados)'], ['bottom-up', 'bottom-up (frame em execução primeiro)']], F.mode, (v) => { F.mode = v; F.zoom = null; render(); }, 'Direção')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: F.includeIdle, onchange: (e) => { F.includeIdle = e.target.checked; F.zoom = null; render(); } }), 'incluir ociosas', helpBtn('thr.hideIdle')),
      field('Largura do gráfico', 'step.flame', select([[1000, '1000 px'], [1600, '1600 px'], [2400, '2400 px'], [4000, '4000 px']], F.width, (v) => { F.width = Number(v); render(); }, 'Largura do flame graph')),
      h('button', { type: 'button', disabled: !F.zoom, onclick: () => { F.zoom = F.zoom.length > 1 ? F.zoom.slice(0, -1) : null; render(); }, text: '← Pilha pai' }),
      h('button', { type: 'button', disabled: !F.zoom, onclick: () => { F.zoom = null; render(); }, text: 'Resetar gráfico' }));
    let root = fl.tree;
    if (!root.value) return [...head, bar, h('p', { class: 'empty', text: 'Nenhuma thread com frames nesta amostra (ociosas ocultas: marque "incluir ociosas").' })];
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
    const svg = s('svg', { class: 'flame', viewBox: `0 0 ${W} ${(maxD + 1) * rowH}`, width: W, height: (maxD + 1) * rowH, role: 'img', 'aria-label': 'Flame graph' });
    for (const r of rects) {
      const fam = /^(java|jdk|sun|javax)\./.test(r.n.name) ? FLAME.jdk : /^(org|io|com\.ibm)\./.test(r.n.name) ? FLAME.lib : FLAME.app;
      const g = s('g', { tabindex: '0', role: 'button', 'aria-label': `${r.n.name}: ${r.n.value} threads`, transform: `translate(${r.x},${r.d * rowH})` },
        s('rect', { width: Math.max(0, r.w - 0.5), height: rowH - 1, style: `fill:hsl(${fam.h} ${fam.s}% ${fam.l + (r.d % 4) * 4}%)` }),
        r.w > 40 ? s('text', { x: 3, y: 13, style: 'fill:#111', text: r.n.name.slice(0, Math.floor(r.w / 6.5)) }) : null,
        s('title', { text: `${r.n.name}\n${r.n.value} thread(s)` }));
      const zoom = () => { if (r.d > 0) { F.zoom = r.path; render(); } };
      g.addEventListener('click', zoom);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zoom(); } });
      svg.append(g);
    }
    const crumbs = h('div', { class: 'row', 'aria-label': 'Caminho da pilha' }, h('button', { type: 'button', onclick: () => { F.zoom = null; render(); }, text: 'Todas as threads' }),
      (F.zoom || []).map((name, i) => h('button', { type: 'button', class: 'link mono', onclick: () => { F.zoom = F.zoom.slice(0, i + 1); render(); }, text: `› ${name}` })),
      F.zoom && F.zoom.length ? h('button', { type: 'button', title: 'Abrir a vista Threads filtrada pelas threads que passam por este frame',
        onclick: () => { const fr = F.zoom[F.zoom.length - 1]; S.thr.filter = { q: fr, showInternal: true }; S.thr.snapshotId = F.snapshotId; S.thr.page = 1; S.thr.group = false; go('threads'); }, text: 'Ver threads neste frame →' }) : null);
    return [...head, h('div', { class: 'xp-src', 'data-xp-title': 'Flame graph', 'data-guide': 'flame' }, bar, crumbs, h('div', { class: 'legend' }, [['jdk', 'JDK'], ['lib', 'bibliotecas / servidor'], ['app', 'demais (em geral, aplicação)']].map(([k, t]) => h('span', null, h('i', { class: 'swatch', style: `background:hsl(${FLAME[k].h} ${FLAME[k].s}% ${FLAME[k].l + 4}%)` }), t)), helpBtn('fl.colors')),
      h('div', { class: 'flamebox' }, svg))];
  }

  // ---------- Heap vs. nativo ----------
  async function vNative() {
    const n = await api('GET', C('native'));
    const out = [focusBox(), h('h2', null, 'Heap vs. nativo', helpBtn('step.native')), h('p', { class: 'lead', text: 'Junta todos os números de memória do caso — heap dump, histograma, thread dump, GC log, NMT e javacore — para comparar o heap Java com o resto do processo. Útil quando o processo (RSS, limite do contêiner) cresce mas o heap não.' })];
    const F = n.figures || {};
    const nf = (n.nmt && n.nmt.facts) || {};
    const src = (x) => (x ? x.src : null);
    const tile = (title, help, value, hint, missing, tone) => h('div', { class: `tile${missing ? ' off' : ''}${tone ? ` t-${tone}` : ''}` },
      h('div', { class: 'tt' }, title, helpBtn(help)), h('div', { class: 'v', text: value }), h('div', { class: 'muted small', text: hint || '' }));
    const stTop = n.threads ? Object.entries(n.threads.byState).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, c]) => `${c} ${k}`).join(', ') : '';
    const gs = n.gc && n.gc.summary;
    out.push(h('h3', null, 'Números-chave', helpBtn('nat.tiles')), h('div', { class: 'tiles', 'data-guide': 'native-summary' },
      tile('Heap em uso', 'nat.heapUsed', F.heapUsed ? fmtB(F.heapUsed.bytes) : '—', src(F.heapUsed) || 'falta: heap dump, histograma, javacore ou GC log', !F.heapUsed),
      tile('Heap comprometido', 'nat.heapCommitted', F.heapCommitted ? fmtB(F.heapCommitted.bytes) : '—', src(F.heapCommitted) || 'falta: NMT, GC log ou javacore', !F.heapCommitted),
      tile('Limite do heap (-Xmx)', 'nat.heapLimit', F.heapLimit ? fmtB(F.heapLimit.bytes) : '—', src(F.heapLimit) || 'falta: NMT', !F.heapLimit),
      tile('Nativo fora do heap', 'nat.nonHeap', nf.nonHeapCommittedBytes != null ? fmtB(nf.nonHeapCommittedBytes) : '—', n.nmt ? `NMT "${n.nmt.label}" (comprometido)` : 'falta: NMT', nf.nonHeapCommittedBytes == null),
      tile('Threads', 'nat.threads', nf.threads != null ? fmtN(nf.threads) : n.threads ? fmtN(n.threads.count) : '—', nf.threads != null ? `NMT; pilhas ${fmtB(nf.threadStackCommittedBytes)} comprometidas` : n.threads ? `thread dump: ${stTop}` : 'falta: thread dump ou NMT', nf.threads == null && !n.threads),
      tile('Classes', 'nat.classes', nf.classes != null ? fmtN(nf.classes) : n.heap ? fmtN(n.heap.classes) : '—', nf.classes != null ? 'carregadas (NMT)' : n.heap ? 'com instâncias no heap dump' : 'falta: NMT ou heap dump', nf.classes == null && !n.heap),
      tile('Sobrecarga de GC', 'gc.overhead', gs && gs.gcOverheadPct != null ? `${gs.gcOverheadPct}%` : '—', gs ? `${fmtN(gs.count)} pausas, maior ${fmtMs(gs.maxPauseMs)}` : 'falta: GC log', !(gs && gs.gcOverheadPct != null)),
      tile('Piso após Full GC', 'gc.floor', gs ? (gs.risingFloorAfterFull ? 'subindo' : gs.fullCount ? 'estável' : 'sem Full GC') : '—', gs && (gs.floorsAfterFull || []).length ? (gs.floorsAfterFull || []).slice(-5).map(fmtB).join(' → ') : gs ? 'nenhum Full GC no log' : 'falta: GC log', !gs, gs && gs.risingFloorAfterFull ? 'warn' : null)));
    const gauge = heapGauge(F);
    if (gauge) out.push(h('h3', null, 'Heap: em uso × comprometido × limite', helpBtn('nat.gauge')), gauge);
    if (n.nmt && n.nmt.rows.length) out.push(h('h3', null, 'Composição da memória rastreada pela JVM (NMT)', helpBtn('nat.compose')), nmtStack(n.nmt));
    out.push(h('div', { class: 'cards' },
      h('section', { class: 'card know', 'aria-label': 'Leituras cruzadas' }, h('h3', null, 'Leituras cruzadas', helpBtn('nat.readings')),
        n.readings.length ? h('ul', null, n.readings.map((r) => h('li', null, r.text, h('div', { class: 'muted small', text: `fonte: ${r.source}` })))) : h('p', { class: 'muted', text: 'Nenhuma fonte de memória no caso ainda.' })),
      h('section', { class: 'card cannot', 'aria-label': 'O que falta' }, h('h3', null, 'O que estes artefatos não medem', helpBtn('nat.missing')),
        n.missing.length ? h('ul', null, n.missing.map((x) => h('li', { text: x }))) : h('p', { class: 'muted', text: 'Todas as fontes desta vista estão presentes.' }),
        h('p', { class: 'muted small', text: 'Memória de bibliotecas nativas (JNI, glibc arenas, mmap de terceiros) não aparece em nenhuma destas fontes; compare o comprometido do NMT com o RSS do processo (ps, top, /proc/<pid>/status).' }))));
    if (n.nmtCompare) {
      const c = n.nmtCompare;
      const max = Math.max(1, ...c.rows.map((r) => Math.abs(r.deltaBytes)));
      out.push(h('h3', null, `Variação entre coletas NMT: "${c.from.label}" → "${c.to.label}"`, helpBtn('nat.nmtDiff')),
        table({ caption: 'Variação NMT', rows: c.rows.filter((r) => r.beforeBytes || r.afterBytes), cols: [
          { k: 'category', label: 'Categoria', help: 'nmt.category', render: (r) => h('span', null, r.category, r.heap ? h('span', { class: 'muted', text: ' (heap Java)' }) : null) },
          { k: 'beforeBytes', label: 'Antes', help: 'nmt.before', num: true, render: (r) => fmtB(r.beforeBytes) },
          { k: 'afterBytes', label: 'Depois', help: 'nmt.after', num: true, render: (r) => fmtB(r.afterBytes) },
          { k: 'deltaBytes', label: 'Variação', help: 'nmt.delta', num: true, render: (r) => h('span', { class: r.deltaBytes > 0 && !r.heap ? 'warn' : null, text: `${r.deltaBytes > 0 ? '+' : r.deltaBytes < 0 ? '−' : ''}${fmtB(Math.abs(r.deltaBytes))}${r.deltaPct != null ? ` (${r.deltaPct > 0 ? '+' : ''}${r.deltaPct}%)` : ''}` }) },
          { k: 'bar', label: 'Proporção', help: 'mem.bar', render: (r) => h('div', { class: 'barcell' }, h('div', { class: 'bar', style: `width:${Math.max(1, Math.round((Math.abs(r.deltaBytes) / max) * 100))}%;${r.deltaBytes < 0 ? 'background:var(--ok)' : r.heap ? '' : 'background:var(--warn)'}` })) },
        ] }));
    }
    if (n.gc) {
      const g = n.gc.summary;
      out.push(h('h3', null, `GC log: ${n.gc.label}`, helpBtn('nat.gc')), h('dl', { class: 'grid2' },
        h('dt', null, 'Pausas', helpBtn('gc.count')), h('dd', { text: `${fmtN(g.count)} (${fmtN(g.fullCount)} Full)` }),
        h('dt', null, 'Tempo total em pausa', helpBtn('gc.total')), h('dd', { text: fmtMs(g.totalPauseMs) }),
        h('dt', null, 'Maior pausa', helpBtn('gc.max')), h('dd', { text: fmtMs(g.maxPauseMs) }),
        h('dt', null, 'Sobrecarga de GC', helpBtn('gc.overhead')), h('dd', { text: g.gcOverheadPct == null ? '—' : `${g.gcOverheadPct}% de ${g.spanS} s` }),
        h('dt', null, 'Piso após Full GC subindo', helpBtn('gc.floor')), h('dd', { text: g.risingFloorAfterFull ? 'sim' : 'não' })), gcChart(n.gc.pauses));
    }
    if (n.nmt) {
      const max = Math.max(1, ...n.nmt.rows.map((r) => r.committedBytes));
      out.push(h('h3', null, `Native Memory Tracking: ${n.nmt.label}`, helpBtn('nat.nmt')), n.nmt.total ? h('p', { text: `Total: reservado ${fmtB(n.nmt.total.reservedBytes)}, comprometido ${fmtB(n.nmt.total.committedBytes)}.` }) : null,
        table({ caption: 'NMT', rows: n.nmt.rows, cols: [
          { k: 'category', label: 'Categoria', help: 'nmt.category' },
          { k: 'committedBytes', label: 'Comprometido', help: 'nmt.committed', num: true, render: (r) => fmtB(r.committedBytes) },
          { k: 'bar', label: 'Proporção', help: 'mem.bar', render: (r) => h('div', { class: 'barcell' }, h('div', { class: 'bar', style: `width:${Math.max(1, Math.round((r.committedBytes / max) * 100))}%` })) },
          { k: 'reservedBytes', label: 'Reservado', help: 'nmt.reserved', num: true, render: (r) => fmtB(r.reservedBytes) },
        ] }));
    }
    if (n.javacore) {
      const j = n.javacore;
      out.push(h('h3', null, `javacore: ${j.label}`, helpBtn('nat.javacore')), h('dl', { class: 'grid2' },
        h('dt', null, 'Heap total', helpBtn('j9.total')), h('dd', { text: fmtB(j.memory.totalBytes) }),
        h('dt', null, 'Heap em uso', helpBtn('j9.inUse')), h('dd', { text: fmtB(j.memory.inUseBytes) }),
        h('dt', null, 'Heap livre', helpBtn('j9.free')), h('dd', { text: fmtB(j.memory.freeBytes) })));
      if (j.nativeMemory.length) out.push(h('h3', null, 'Memória nativa (NATIVEMEMINFO)', helpBtn('j9.native')), table({ caption: 'NATIVEMEMINFO', rows: j.nativeMemory.slice(0, 200), cols: [
        { k: 'name', label: 'Componente', help: 'j9.component', render: (r) => h('span', { style: `padding-left:${r.depth * 14}px`, text: r.name }) },
        { k: 'bytes', label: 'Bytes', help: 'j9.bytes', num: true, render: (r) => fmtB(r.bytes) },
        { k: 'allocations', label: 'Alocações', help: 'j9.allocs', num: true, render: (r) => fmtN(r.allocations) },
      ] }));
      if (j.cgroup && j.cgroup.length) out.push(h('h3', null, 'Limites do contêiner (cgroup)', helpBtn('j9.cgroup')), h('dl', { class: 'grid2', 'data-guide': 'container-limits' }, j.cgroup.flatMap((c) => [h('dt', { text: c.key }), h('dd', { class: 'mono', text: cgroupValue(c) })])));
    }
    const S0 = n.sources;
    const has = (x) => (Array.isArray(x) ? (x.length ? x.join(', ') : null) : x);
    const SRC = [
      ['Thread dump', S0.threadDump, 'Número de threads e estados; estimativa de reserva de pilha.', 'jcmd <pid> Thread.print -l'],
      ['Heap dump', S0.heapDump, 'Heap em uso (objetos vivos), classes com instâncias, maiores retentores.', 'jcmd <pid> GC.heap_dump /caminho/heap.hprof'],
      ['Histograma de classes', S0.histogram, 'Heap em uso por classe (bytes rasos), sem gerar dump completo.', 'jcmd <pid> GC.class_histogram'],
      ['GC log', S0.gcLog, 'Heap antes/depois de cada GC, heap comprometido, pausas e piso após Full GC.', 'java -Xlog:gc:file=gc.log:time,uptime,level,tags …   (JDK 9+; na inicialização)'],
      ['NMT (2 coletas ou mais)', has(S0.nmt), 'Memória comprometida por categoria (heap, threads, classes, JIT, GC…), -Xmx, nº de threads e classes; crescimento entre coletas.', 'java -XX:NativeMemoryTracking=summary …   e depois: jcmd <pid> VM.native_memory summary  (repita após um intervalo)'],
      ['javacore (OpenJ9)', S0.javacore, 'Heap total/em uso/livre, memória nativa por componente e limites do contêiner.', 'jcmd <pid> Dump.java   ou   kill -3 <pid>'],
    ];
    out.push(h('h3', null, 'Fontes desta vista', helpBtn('nat.sources')), h('p', { class: 'muted', text: 'Anexe as que faltam na etapa 1 (Artefatos). Todas são lidas na triagem; nenhuma precisa de "aprofundar".' }),
      h('table', { class: 'data' }, h('caption', { class: 'sr', text: 'Fontes de memória' }),
        h('thead', null, h('tr', null, ['Fonte', 'No caso', 'O que acrescenta', 'Como coletar'].map((x) => h('th', { scope: 'col', text: x })))),
        h('tbody', null, SRC.map(([name, got, adds, cmd]) => h('tr', null,
          h('th', { scope: 'row', text: name }),
          h('td', null, got ? h('span', { class: 'badge b-confirmado', title: got, text: 'presente' }) : h('span', { class: 'badge', text: 'ausente' }), got ? h('div', { class: 'muted small mono', text: got }) : null),
          h('td', { text: adds }),
          h('td', null, h('code', { class: 'mono small', text: cmd }), ' ', h('button', { type: 'button', class: 'link', 'aria-label': `Copiar comando: ${name}`, onclick: () => copyText(cmd) , text: 'copiar' })))))));
    return out;
  }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); say('Comando copiado.'); } catch { say('Não foi possível copiar; selecione o texto manualmente.'); }
  }
  function cgroupValue({ key, value }) {
    const raw = String(value).trim();
    if (/^(?:max|-1)$/i.test(raw) && /limit|quota|max/i.test(key)) return `${raw} (sem limite)`;
    if (!/memory|bytes/i.test(key) || !/^\d+(?:\s*(?:B|bytes))?$/i.test(raw)) return raw;
    const n = Number(raw.replace(/\s*(?:B|bytes)$/i, ''));
    return Number.isFinite(n) ? `${raw} (${fmtB(n)})` : raw;
  }
  function heapGauge(F) {
    const used = F.heapUsed && F.heapUsed.bytes; const com = F.heapCommitted && F.heapCommitted.bytes; const lim = F.heapLimit && F.heapLimit.bytes;
    if (used == null || (com == null && lim == null)) return null;
    const max = Math.max(used, com || 0, lim || 0) || 1;
    const pct = (v) => `${Math.max(0.5, (v / max) * 100).toFixed(2)}%`;
    return h('div', { class: 'gauge', role: 'img', 'aria-label': `Heap em uso ${fmtB(used)}${com != null ? `, comprometido ${fmtB(com)}` : ''}${lim != null ? `, limite ${fmtB(lim)}` : ''}` },
      h('div', { class: 'g-track' },
        lim != null ? h('div', { class: 'g-lim', style: `width:${pct(lim)}`, title: `Limite (-Xmx): ${fmtB(lim)}` }) : null,
        com != null ? h('div', { class: 'g-com', style: `width:${pct(com)}`, title: `Comprometido: ${fmtB(com)}` }) : null,
        h('div', { class: 'g-used', style: `width:${pct(used)}`, title: `Em uso: ${fmtB(used)}` })),
      h('div', { class: 'legend' },
        h('span', null, h('i', { style: 'background:var(--accent);height:10px' }), `em uso ${fmtB(used)}`),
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
    const segs = [...shown.map((r) => ({ name: r.category, bytes: r.committedBytes })), ...(other ? [{ name: 'Outras', bytes: other }] : [])];
    const total = segs.reduce((s, x) => s + x.bytes, 0) || 1;
    return h('figure', { class: 'fig' },
      h('div', { class: 'stackbar', role: 'img', 'aria-label': `Composição: ${segs.map((x) => `${x.name} ${fmtB(x.bytes)}`).join('; ')}` },
        segs.map((x, i) => h('div', { style: `width:${((x.bytes / total) * 100).toFixed(2)}%;background:${NMT_COLORS[i % NMT_COLORS.length]}`, title: `${x.name}: ${fmtB(x.bytes)} (${((x.bytes / total) * 100).toFixed(1)}%)` }))),
      h('div', { class: 'legend' }, segs.map((x, i) => h('span', null, h('i', { style: `background:${NMT_COLORS[i % NMT_COLORS.length]};height:10px` }), `${x.name} ${fmtB(x.bytes)} (${((x.bytes / total) * 100).toFixed(1)}%)`))),
      h('figcaption', { class: 'muted small', text: `Total comprometido rastreado: ${fmtB(nmt.total ? nmt.total.committedBytes : total)}. Java Heap é o heap; o resto é memória nativa da JVM.` }));
  }
  function gcChart(pauses) {
    if (!pauses.length) return null;
    const W = 900; const H = 200; const pad = 40;
    const xs = pauses.map((p, i) => (p.uptimeS != null ? p.uptimeS : i));
    const x0 = Math.min(...xs); const x1 = Math.max(...xs) || 1;
    const yMax = Math.max(...pauses.map((p) => p.heapBytes || p.beforeBytes)) || 1;
    const X = (v) => pad + ((v - x0) / (x1 - x0 || 1)) * (W - pad - 10);
    const Y = (v) => H - 20 - (v / yMax) * (H - 40);
    const line = (key) => pauses.map((p, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(p[key]).toFixed(1)}`).join(' ');
    return h('figure', { class: 'fig xp-src', 'data-xp-title': 'Heap antes e depois de cada GC' }, h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--warn)' }), 'heap antes do GC'), h('span', null, h('i', { style: 'background:var(--accent)' }), 'heap depois do GC (piso)'), helpBtn('gc.chart')),
      s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Heap antes e depois de cada GC ao longo do tempo' },
        s('line', { x1: pad, y1: H - 20, x2: W - 10, y2: H - 20, style: 'stroke:var(--line)' }),
        s('text', { x: 2, y: 14, text: fmtB(yMax) }), s('text', { x: 2, y: H - 22, text: '0' }),
        s('path', { d: line('beforeBytes'), style: 'fill:none;stroke:var(--warn);stroke-width:1.5' }),
        s('path', { d: line('afterBytes'), style: 'fill:none;stroke:var(--accent);stroke-width:2' }),
        ...pauses.filter((p) => /Full/.test(p.kind)).map((p) => s('circle', { cx: X(p.uptimeS ?? 0), cy: Y(p.afterBytes), r: 3.5, style: 'fill:var(--bad)' }, s('title', { text: `Full GC: ${fmtB(p.afterBytes)} após, pausa ${fmtMs(p.pauseMs)}` })))));
  }

  // ---------- Configurações ----------
  async function vSettings() {
    const st = S.settings || await api('GET', '/api/settings');
    S.health = (await api('GET', `/api/state?instance=${encodeURIComponent(S.iid)}`)).health;
    const rootIn = h('input', { type: 'text', size: 50, placeholder: 'C:\\dumps ou /var/dumps', 'aria-label': 'Nova pasta permitida' });
    const jdmpviewIn = h('input', { type: 'text', size: 50, value: st.jdmpviewPath || '', placeholder: 'Caminho absoluto do jdmpview', 'aria-label': 'Caminho do jdmpview local' });
    const save = async (patch) => { try { S.settings = await api('PUT', '/api/settings', patch); say('Configurações salvas.'); render(); } catch (e) { alertBox(e.message); } };
    const hl = S.health;
    const out = [h('h2', null, 'Configurações', helpBtn('step.settings')),
      h('p', { class: 'lead', text: 'Só você altera estas opções, por esta página; o agente não consegue mudar pastas permitidas, Xmx nem o motor.' }),
      h('h3', null, 'Pastas permitidas', helpBtn('set.roots')),
      st.allowedRoots.length ? h('ul', null, st.allowedRoots.map((r) => h('li', null, h('span', { class: 'mono', text: r }), ' ', h('button', { type: 'button', onclick: () => save({ allowedRoots: st.allowedRoots.filter((x) => x !== r) }), text: 'Remover' })))) : h('p', { class: 'muted', text: 'Nenhuma: anexar por caminho está desligado (envio de arquivo continua funcionando).' }),
      h('div', { class: 'toolbar' }, rootIn, h('button', { type: 'button', onclick: () => rootIn.value.trim() && save({ allowedRoots: [...st.allowedRoots, rootIn.value.trim()] }), text: 'Adicionar pasta' })),
      h('h3', null, 'Privacidade', helpBtn('set.masking')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: st.masking, disabled: true }), 'Mascarar CPF, CNPJ, e-mail, tokens e números longos (sempre ligado para o agente)'),
      h('h3', null, 'Motor de heap', helpBtn('set.engine')),
      h('p', { text: 'Opcional: use um jdmpview confiável instalado localmente para PHD. Ele roda fora do contêiner, sem isolamento de rede ou limite de recursos do Docker. HPROF continua usando Docker.' }),
      h('div', { class: 'toolbar' }, jdmpviewIn, h('button', { type: 'button', onclick: () => save({ jdmpviewPath: jdmpviewIn.value.trim() || null }), text: 'Salvar motor PHD' })),
      h('div', { class: 'toolbar' },
        field('Xmx do MAT em GiB (vazio = automático)', 'set.xmx', h('input', { type: 'number', min: 1, max: 64, value: st.xmxGiB || '', onchange: (e) => save({ xmxGiB: e.target.value ? Number(e.target.value) : null }) })),
        field('Limite de upload (GiB)', 'set.upload', h('input', { type: 'number', min: 1, max: 200, value: st.maxUploadGiB, onchange: (e) => save({ maxUploadGiB: Number(e.target.value) }) }))),
      h('h3', null, 'Saúde do ambiente', helpBtn('set.health')),
      h('dl', { class: 'grid2' },
        h('dt', null, 'Docker', helpBtn('set.docker')), h('dd', { text: hl.docker.available ? `disponível (${fmtB(hl.docker.memTotal)} de memória, ${hl.docker.cpus} CPUs)` : `indisponível: ${hl.docker.reason}` }),
        h('dt', null, 'Arquivos do motor', helpBtn('set.engineFiles')), h('dd', { text: hl.engineFiles ? 'presentes' : 'ausentes — o motor Docker fica desabilitado (veja o README)' }),
        h('dt', null, 'Pasta de dados', helpBtn('set.dataDir')), h('dd', { class: 'mono', text: hl.dataDir }),
        h('dt', null, 'Análise em execução', helpBtn('set.queue')), h('dd', { text: hl.runningJob || 'nenhuma' })),
      h('h3', null, 'Casos', helpBtn('set.cases')),
      table({ caption: 'Casos', rows: S.cases.filter((c) => !c.error), cols: [
        { k: 'title', label: 'Caso', help: 'case.title' },
        { k: 'artifacts', label: 'Artefatos', help: 'case.artifacts', num: true },
        { k: 'sizeBytes', label: 'Tamanho em disco', help: 'case.size', num: true, render: (c) => fmtB(c.sizeBytes) },
        { k: 'ageDays', label: 'Idade (dias)', help: 'case.age', num: true },
        { k: 'act', label: 'Ações', help: 'case.actions', render: (c) => h('button', { type: 'button', onclick: async () => { S.caseId = c.id; renderCasePicker(); await requestDiscard(null); }, text: 'Descartar caso…' }) },
      ] })];
    if (S.caseId) {
      const log = await api('GET', C('audit'));
      out.push(h('h3', null, 'Registro do caso atual', helpBtn('set.audit')), log.length ? table({ caption: 'Registro', rows: log.slice(-100).reverse(), cols: [
        { k: 'at', label: 'Quando', help: 'audit.at' }, { k: 'event', label: 'Evento', help: 'audit.event' }, { k: 'by', label: 'Por', help: 'audit.by' },
        { k: 'detail', label: 'Detalhe', help: 'audit.detail', render: (r) => Object.entries(r).filter(([k]) => !['at', 'event', 'by'].includes(k)).map(([k, v]) => `${k}=${v}`).join(' ') },
      ] }) : h('p', { class: 'muted', text: 'Vazio.' }));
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
        if (inst.focus && inst.seq !== S.focusSeq) { S.focusSeq = inst.seq; applyFocus(inst.focus, false); }
        return;
      }
      if (e.type === 'cases' || e.type === 'case') { S.cases = await api('GET', '/api/cases').catch(() => S.cases); renderCasePicker(); }
      if (e.type === 'settings') S.settings = await api('GET', '/api/settings').catch(() => S.settings);
      if ((e.caseId && e.caseId === S.caseId) || e.type === 'cases') { if (!document.querySelector('dialog[open]')) rerender(); }
    };
    es.onerror = () => say('Conexão de atualizações interrompida; tentando de novo…');
  }
  async function boot() {
    S.help = await fetch('/help.pt-BR.json').then((r) => r.json()).catch(() => ({}));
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
    try { await loadState(); } catch (e) { $('#main').replaceChildren(h('div', { class: 'errbox', text: `Falha ao iniciar: ${e.message}` })); return; }
    if (S.caseId && S.view === 'artifacts' && S.cases.find((c) => c.id === S.caseId && c.artifacts > 0)) S.view = 'overview';
    await render();
    await assistant.refresh();
    connectEvents();
  }
  boot();
})();
