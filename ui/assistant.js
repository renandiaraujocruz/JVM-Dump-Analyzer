export function createAssistant({ h, helpBtn, api, context, navigate, resolve }) {
  const panel = document.querySelector('#assistantPanel');
  const toggle = document.querySelector('#askAgent');
  const ring = document.querySelector('#guideHighlight');
  let state = null; let presentationId = null; let index = -1; let playing = false; let timer;
  let target = null; let draft = ''; let sending = false; let message = ''; let request = 0; let transition = 0;
  let navigating = false;
  const current = () => state?.presentation?.steps[index];
  const hideHighlight = () => { target = null; ring.hidden = true; };
  function positionHighlight() {
    if (!target?.isConnected) { ring.hidden = true; return; }
    const r = target.getBoundingClientRect();
    const left = Math.max(4, r.left - 4); const top = Math.max(4, r.top - 4);
    const right = Math.min(innerWidth - 4, r.right + 4); const bottom = Math.min(innerHeight - 4, r.bottom + 4);
    ring.hidden = right <= left || bottom <= top;
    ring.style.left = `${left}px`; ring.style.top = `${top}px`;
    ring.style.width = `${Math.max(0, right - left)}px`; ring.style.height = `${Math.max(0, bottom - top)}px`;
    panel.classList.toggle('assistant-left', r.left + r.width / 2 > innerWidth * 0.6 && innerWidth > 900);
  }
  function pause(note = '') {
    playing = false; clearTimeout(timer);
    if (note) message = note;
  }
  function interrupt() {
    ++transition; navigating = false; pause('Guia pausado após navegação manual. Use Retomar etapa para voltar.');
    hideHighlight(); draw();
  }
  function show() { panel.hidden = false; toggle.setAttribute('aria-expanded', 'true'); }
  function schedule() {
    clearTimeout(timer);
    if (!playing || !current()) return;
    if (document.hidden) { pause('Reprodução pausada enquanto o canvas não está visível.'); draw(); return; }
    timer = setTimeout(() => {
      if (index + 1 < state.presentation.steps.length) void step(index + 1);
      else { pause('Fim do guia. Você pode rever qualquer etapa.'); draw(); }
    }, current().durationMs);
  }
  async function step(next) {
    const run = ++transition;
    clearTimeout(timer); hideHighlight(); navigating = true;
    index = next; message = 'Abrindo evidência…'; draw();
    try {
      await navigate(current(), () => run === transition);
      if (run !== transition) return;
      target = resolve(current());
      if (!target) throw new Error('O alvo não está disponível nesta amostra/vista. Confira o ID, os filtros e os artefatos do caso.');
      target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise((done) => requestAnimationFrame(done));
      if (run !== transition) return;
      navigating = false; positionHighlight(); message = ''; draw(); schedule();
    } catch (e) {
      if (run !== transition) return;
      navigating = false; pause(`Não foi possível destacar esta etapa: ${e.message}`); hideHighlight(); draw();
    }
  }
  function afterRender() {
    if (navigating || !target || !current()) return;
    target = resolve(current());
    if (!target) { pause('O alvo saiu da vista. Use Retomar etapa para voltar.'); draw(); }
    positionHighlight();
  }
  async function refresh() {
    const token = ++request; const ctx = context();
    try {
      const data = await api('GET', `/api/assistance?instance=${encodeURIComponent(ctx.instanceId)}&caseId=${encodeURIComponent(ctx.caseId || '')}`);
      if (token !== request || context().caseId !== ctx.caseId) return;
      state = data?.caseId === ctx.caseId ? data : null;
      const nextId = state?.presentation?.id || null;
      if (nextId !== presentationId) {
        ++transition; navigating = false; pause(); hideHighlight();
        presentationId = nextId; index = -1; message = '';
        if (nextId) { show(); draw(); if (state.presentation.steps.length) await step(0); }
      }
      draw();
    } catch (e) { if (token === request && context().caseId === ctx.caseId) { message = `Não foi possível carregar a assistência: ${e.message}`; draw(); } }
  }
  async function ask(e) {
    e.preventDefault();
    if (sending) return;
    const ctx = context();
    if (!ctx.caseId) { message = 'Abra um caso antes de perguntar.'; draw(); return; }
    sending = true; pause(); message = 'Enviando pergunta…'; draw();
    try {
      await api('POST', '/api/assistance/ask', { ...ctx, question: draft });
      message = 'Pergunta enviada ao agente desta conversa. A resposta aparecerá aqui.';
      draft = '';
      await refresh();
    } catch (err) { message = err.message; }
    finally { sending = false; draw(); }
  }
  function draw() {
    const p = state?.presentation; const q = state?.question;
    const close = h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Minimizar assistente', onclick: () => { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); }, text: '−' });
    const textarea = h('textarea', { rows: 3, maxlength: 4000, required: true, 'aria-label': 'Pergunta ao agente', disabled: sending,
      placeholder: 'Ex.: o que estas threads estão esperando?', oninput: (e) => { draft = e.target.value; } });
    textarea.value = draft;
    const form = h('form', { onsubmit: ask }, h('label', null, 'Pergunta', helpBtn('assist.question'), textarea),
      h('p', { class: 'muted small', text: 'Envia sua pergunta mascarada e apenas IDs do contexto ao agente desta conversa. Pode consumir uma solicitação ao modelo. Não envia a tela nem valores revelados.' }),
      h('button', { type: 'submit', class: 'primary', disabled: sending || !context().caseId, text: sending ? 'Enviando…' : 'Enviar pergunta' }));
    panel.replaceChildren(...[h('div', { class: 'row assistant-head' }, h('h2', { text: 'Assistente do caso' }), helpBtn('assist.guide'), h('span', { class: 'spacer' }), close),
      q ? h('p', { class: 'small assistant-question', text: `Pergunta: ${q.text}` }) : null,
      q?.status === 'failed' ? h('p', { class: 'errbox', text: `Falha no envio: ${q.error}` }) : null,
      q?.status === 'sent' && p?.questionId !== q.id ? h('p', { class: 'muted', text: 'Aguardando resposta do agente. Você pode continuar usando o canvas.' }) : null,
      p ? h('details', { open: !p.steps.length }, h('summary', { text: 'Resposta do agente' }), h('div', { class: 'assistant-answer', text: p.answer })) : null,
      p?.steps.length ? h('section', { class: 'assistant-step', 'aria-label': 'Guia de evidências' },
        h('p', { class: 'small', text: `Etapa ${index + 1} de ${p.steps.length}${playing ? ' · reprodução automática' : ' · pausado'}` }),
        h('p', { class: 'assistant-answer', text: current()?.text || '' }),
        h('div', { class: 'row' },
          h('button', { type: 'button', disabled: index <= 0, onclick: () => { pause(); void step(index - 1); }, text: '← Anterior' }),
          h('button', { type: 'button', onclick: () => {
            if (playing) { pause(); draw(); }
            else { playing = true; void step(Math.max(0, index)); }
          }, text: playing ? 'Pausar' : 'Reproduzir' }),
          h('button', { type: 'button', disabled: index >= p.steps.length - 1, onclick: () => { pause(); void step(index + 1); }, text: 'Próxima →' }),
          h('button', { type: 'button', onclick: () => { pause(); void step(Math.max(0, index)); }, text: 'Retomar etapa' }),
          h('button', { type: 'button', onclick: () => { ++transition; navigating = false; pause('Guia interrompido.'); hideHighlight(); draw(); }, text: 'Parar guia' }))) : null,
      h('p', { role: 'status', class: 'small', text: message }),
      p ? h('details', null, h('summary', { text: 'Fazer outra pergunta' }), form) : form].filter((node) => node != null));
  }
  toggle.onclick = () => {
    if (panel.hidden) { show(); draw(); panel.querySelector('textarea')?.focus(); }
    else { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); }
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !ring.hidden) { e.preventDefault(); interrupt(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && playing) { pause('Reprodução pausada enquanto o canvas não está visível.'); draw(); } });
  document.querySelector('main').addEventListener('pointerdown', () => { if (playing) { pause('Reprodução pausada para você explorar a evidência.'); draw(); } });
  document.addEventListener('scroll', positionHighlight, true);
  addEventListener('resize', positionHighlight);
  draw();
  return { refresh, afterRender, interrupt };
}
