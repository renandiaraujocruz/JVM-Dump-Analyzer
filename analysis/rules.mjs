// Rules produce findings with the same contract as the agent and the user. Each rule has a positive and a
// negative test case (test/rules.test.mjs). Rules observe; conclusions start empty for the human/agent.
import { link } from './links.mjs';
import { classify } from './profiles.mjs';
import { tr, trAnd } from '../i18n/server.mjs';

const LOG_FRAME = /^(org\.apache\.log4j|org\.apache\.logging\.log4j|ch\.qos\.logback|java\.util\.logging|org\.jboss\.logmanager|org\.slf4j|com\.ibm\.ejs\.ras|com\.ibm\.ws\.logging)/;
const EVENT_LOOP_IDLE = /(EPoll\.wait|EPollArrayWrapper|epollWait|KQueue|SelectorImpl\.select|WindowsSelectorImpl|NioEventLoop\.select|EpollEventLoop\.epollWait|Native\.epollWait|SingleThreadEventExecutor\.takeTask|LinkedBlockingQueue\.take)/;

function mk(rule, key, f) {
  return {
    id: `rule-${rule}-${key}`.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 120),
    author: `regra:${rule}`, rule, links: [], searchedNotFound: [], ...f,
  };
}
const tref = (t, snap) => ({ kind: 'thread', ref: t.name, snapshotId: snap.id, note: `${t.state}${t.stateRaw ? ' (' + t.stateRaw + ')' : ''}` });
const top = (t, n = 3) => t.frames.slice(0, n).map((f) => f.text);

export function runRules(ctx) {
  const out = [];
  const { samples, locks, cross, histCompare, profileId, poolCapacity = {}, heap, gc, nmt, nmtCompare } = ctx;

  // 1/2. declared deadlocks and inferred cycles (merged across samples)
  const dl = new Map();
  for (const snap of samples) {
    const L = locks.get(snap.id);
    if (!L) continue;
    for (const c of L.cycles) {
      const ts = c.threads.map((id) => snap.threads.find((t) => t.id === id)).filter(Boolean);
      const key = (c.declared ? 'd:' : 'i:') + ts.map((t) => t.name).sort().join('|');
      if (!dl.has(key)) dl.set(key, { c, ts, snaps: [] });
      dl.get(key).snaps.push(snap);
    }
  }
  for (const [key, { c, ts, snaps }] of dl) {
    const snap = snaps[0];
    const L = locks.get(snap.id);
    const links = L.edges.filter((e) => ts.some((t) => t.id === e.from) && (e.type === 'tenta_adquirir' || e.type === 'possui_monitor' || e.type === 'possui_sincronizador'));
    out.push(mk(c.declared ? 'deadlock' : 'ciclo', key, {
      status: c.declared ? 'observação' : 'hipótese',
      claim: c.declared
        ? tr`A JVM declarou deadlock entre ${trAnd(ts.map((t) => `"${t.name}"`))}${snaps.length > 1 ? tr` (presente em ${snaps.length} amostras)` : ''}.`
        : tr`Ciclo de espera inferido entre ${trAnd(ts.map((t) => `"${t.name}"`))}; a JVM não o declarou como deadlock.`,
      links: links.map((e) => ({ ...e, from: snap.threads.find((t) => t.id === e.from)?.name || e.from })),
      evidence: snaps.flatMap((s) => ts.map((t) => tref(s.threads.find((x) => x.name === t.name) || t, s))).slice(0, 12),
      falsifier: c.declared ? tr('Um dump posterior em que essas threads não estejam mais esperando os mesmos monitores.') : tr('Detentoras diferentes em outro dump, ou a JVM não reportar deadlock com -l habilitado.'),
      limits: [tr('O dump é um instante: mostra a espera, não a ordem em que os locks foram adquiridos.'), ...(c.declared ? [] : [tr('Ciclos com sincronizadores j.u.c dependem de "-l" para conhecer as detentoras.')])],
      nextStep: tr('Clique em "Ver evidência" e, no grafo de locks, clique em cada thread do ciclo. No detalhe, compare em "Código envolvido (frames observados)" a ordem em que cada uma adquiriu os locks (linhas "↳ detém o monitor").'),
      focus: { view: 'locks', snapshotId: snap.id, selection: ts[0]?.id },
    }));
  }

  // 3/4. contended locks and waits without a known holder, merged by (lock class, holder name)
  const cont = new Map();
  for (const snap of samples) {
    const L = locks.get(snap.id);
    if (!L) continue;
    for (const m of L.monitors) {
      if (m.contended < 1) continue;
      const holder = m.holders.length ? snap.threads.find((t) => t.id === m.holders[0]) : null;
      if (!holder && m.kind === 'synchronizer' && (snap.capabilities.ownableSynchronizers === 'supported' || /ConditionObject$/.test(m.cls || ''))) {
        // parked threads without a holder are typically idle workers on a Condition (a Condition never has an owner)
        if (m.parked.every((id) => snap.threads.find((t) => t.id === id)?.idle)) continue;
      }
      if (!holder && m.contended < 2) continue;
      const key = `${m.cls}|${holder ? holder.name : '?'}`;
      if (!cont.has(key)) cont.set(key, { m, holder, snaps: [], max: 0 });
      const e = cont.get(key);
      e.snaps.push(snap);
      e.max = Math.max(e.max, m.contended);
    }
  }
  for (const [key, { m, holder, snaps, max }] of cont) {
    const snap = snaps[snaps.length - 1];
    const waiters = [...m.waiters, ...m.parked].map((id) => snap.threads.find((t) => t.id === id)).filter(Boolean);
    if (!holder && max < 2) continue;
    const isLog = (holder && holder.frames.some((f) => LOG_FRAME.test(f.cls))) || waiters.some((w) => w.frames.slice(0, 12).some((f) => LOG_FRAME.test(f.cls)));
    if (holder) {
      out.push(mk('contencao', key, {
        status: 'observação',
        claim: tr`${max} thread(s) esperam ${m.kind === 'synchronizer' ? tr('o sincronizador') : tr('o monitor')} ${m.cls || m.addr}, detido por "${holder.name}" (${holder.state}${holder.stateRaw ? ' ' + holder.stateRaw : ''})${snaps.length > 1 ? tr`, em ${snaps.length} amostras` : ''}.`,
        links: [
          link(m.kind === 'synchronizer' ? 'possui_sincronizador' : 'possui_monitor', holder.name, m.addr, 'demonstrado'),
          ...waiters.slice(0, 5).map((w) => link(m.kind === 'synchronizer' ? 'estacionada_em' : 'tenta_adquirir', w.name, m.addr, 'demonstrado')),
        ],
        evidence: [tref(holder, snap), ...waiters.slice(0, 4).map((w) => tref(w, snap)), { kind: 'monitor', ref: `${m.cls}@${m.addr}`, snapshotId: snap.id }],
        searchedNotFound: snaps.length < 2 ? [tr('Outras amostras para saber se a fila persiste (só há uma).')] : [],
        falsifier: tr('Em amostras seguidas a thread que detém o lock muda e a fila esvazia: contenção transitória, não travamento.'),
        limits: [tr('O dump não mostra há quanto tempo a thread detém o lock.'), tr`Código envolvido (frames observados) na detentora: ${top(holder).join(' ← ') || '—'}.`],
        nextStep: tr`Clique em "Ver evidência" e, no grafo de locks, clique na thread "${holder.name}". No detalhe, veja em "Código envolvido (frames observados)" o que ela faz enquanto detém o lock (I/O, sleep, outro lock?).`,
        focus: { view: 'locks', snapshotId: snap.id, selection: m.addr },
      }));
      if (isLog) {
        out.push(mk('lock-de-log', key, {
          status: 'hipótese',
          claim: tr`A disputa em ${m.cls} envolve frames de logging: escrita de log pode estar serializando ${max} thread(s).`,
          links: [link(m.kind === 'synchronizer' ? 'possui_sincronizador' : 'possui_monitor', holder.name, m.addr, 'demonstrado')],
          evidence: [tref(holder, snap), ...waiters.slice(0, 3).map((w) => tref(w, snap))],
          searchedNotFound: [],
          falsifier: tr('A detentora não está em frames de appender/logger, ou a fila some ao reduzir o nível de log.'),
          limits: [tr('Appenders síncronos e assíncronos com fila cheia produzem o mesmo sintoma.')],
          nextStep: tr('Verifique se o appender é síncrono (FileAppender/ConsoleAppender) e o volume de log nas threads da fila.'),
          focus: { view: 'locks', snapshotId: snap.id, selection: m.addr },
        }));
      }
    } else {
      const withOwnable = snap.capabilities.ownableSynchronizers === 'supported';
      out.push(mk('sem-detentora', key, {
        status: 'observação',
        claim: tr`${max} thread(s) esperam ${m.cls || m.addr}, mas nenhuma thread aparece detendo esse lock.`,
        evidence: waiters.slice(0, 5).map((w) => tref(w, snap)),
        searchedNotFound: [tr('Thread detentora na lista de "Locked ownable synchronizers" ou de monitores.')],
        falsifier: withOwnable ? tr('Filas vazias em outra amostra, ou uma detentora listada nos sincronizadores possuídos de outra amostra.') : tr('Um dump com "-l" (HotSpot) que mostre a detentora, ou filas vazias em outra amostra.'),
        limits: [withOwnable ? tr('A detentora pode ser uma thread que já terminou ou um lock liberado entre linhas do dump.') : tr('Este dump não lista sincronizadores j.u.c possuídos (sem "-l").')],
        // "-l" only helps when the dump lacks the "Locked ownable synchronizers" sections.
        nextStep: snap.vm !== 'hotspot' ? tr('Compare com outro javacore e procure "Parked on … Owned by".')
          : withOwnable ? tr('O dump já lista os sincronizadores possuídos (-l). Abra a thread em espera e veja em "Código envolvido" se ela espera trabalho (fila de pool, Condition) ou um recurso; compare com as outras amostras.')
            : tr('Colete com "jstack -l <pid>" ou "jcmd <pid> Thread.print -l".'),
        focus: { view: 'locks', snapshotId: snap.id, selection: m.addr },
      }));
    }
  }

  // 5/6. repeated stacks and CPU deltas across samples
  if (cross) {
    // A wait that repeats is what a scheduler or housekeeping daemon does all day (Object.wait/park with a timeout):
    // one finding per thread only when the repetition can mean a stuck thread or a hot loop; the other waits are
    // listed together in one finding.
    const threadOf = (s) => {
      const snapId = s.refs[s.refs.length - 1];
      const snap = samples.find((x) => x.id === snapId);
      return { snap, t: snap && snap.threads.find((x) => x.id === s.threadIds[s.threadIds.length - 1]) };
    };
    const waitsHeldLock = (t, snap) => {
      if (t.waitingToLock) return true;
      if (!t.parkedOn) return false;
      const mon = locks.get(snap.id)?.monitors.find((x) => x.addr === t.parkedOn.addr);
      return !!(mon && mon.holders.length);
    };
    const strong = [];
    const waits = [];
    for (const s of cross.repeated) {
      const { snap, t } = threadOf(s);
      const busy = !t || ['RUNNABLE', 'BLOCKED'].includes(s.state) || t.role === 'request-worker' || waitsHeldLock(t, snap);
      (busy ? strong : waits).push(s);
    }
    if (waits.length) {
      const names = waits.map((s) => `"${s.name}" (${s.state})`);
      out.push(mk('stack-repetida-espera', 'todas', {
        status: 'observação',
        claim: tr`${waits.length} thread(s) ficaram esperando com a mesma stack em todas as amostras, sem lock disputado: ${names.slice(0, 12).join(', ')}${waits.length > 12 ? tr` e mais ${waits.length - 12}` : ''}.`,
        links: [],
        evidence: waits.slice(0, 12).map((s) => ({ kind: 'thread', ref: s.name, snapshotId: s.refs[s.refs.length - 1] })),
        searchedNotFound: [tr('Lock disputado por essas threads (nenhuma espera um monitor ou sincronizador que outra thread detém).')],
        falsifier: tr('Uma dessas threads é de atendimento (requisição, mensagem) e a operação dela deveria ter terminado no intervalo.'),
        limits: [tr('Agendadores e daemons de manutenção esperam assim o tempo todo (Object.wait ou park com prazo); a repetição sozinha não distingue espera normal de espera presa.')],
        nextStep: tr('Confira na matriz se alguma delas atende requisições; para as que não atendem, esta repetição é o esperado.'),
        focus: { view: 'matrix' },
      }));
    }
    for (const s of strong.slice(0, 15)) {
      out.push(mk('stack-repetida', s.key, {
        status: 'observação',
        claim: tr`"${s.name}" ficou com a mesma stack (${s.state}) em ${s.samples} amostras seguidas.`,
        links: [],
        evidence: s.refs.map((r) => ({ kind: 'thread', ref: s.name, snapshotId: r })),
        falsifier: tr('Amostras mais espaçadas em que a stack muda (trabalho legítimo que passa muito tempo no mesmo método).'),
        limits: [tr('"Stack repetida" não é "presa": pode ser um loop que sempre passa pelo mesmo frame.'), `Intervalo coberto: ${s.spanText}.`],
        nextStep: tr('Abra a thread e compare o ΔCPU: CPU subindo com stack igual = laço quente; CPU parada = espera.'),
        focus: { view: 'matrix', selection: s.key },
      }));
    }
    for (const c of cross.cpu.slice(0, 5)) {
      if (c.deltaMs < 200) continue;
      out.push(mk('cpu', c.key, {
        status: 'observação',
        claim: tr`"${c.name}" consumiu ${Math.round(c.deltaMs)} ms de CPU entre a primeira e a última amostra${c.intervalMs ? tr` (intervalo de ${Math.round(c.intervalMs)} ms)` : ''}.`,
        links: [],
        evidence: [{ kind: 'thread', ref: c.name, snapshotId: c.lastSnapshot, note: tr`ΔCPU ${Math.round(c.deltaMs)} ms` }],
        falsifier: tr('ΔCPU próximo de zero em uma nova série de amostras na mesma situação.'),
        limits: [tr('ΔCPU vem do contador cpu= do dump; não é %CPU do processo e não inclui threads que nasceram ou morreram no intervalo.')],
        nextStep: tr('Veja os frames do topo nas amostras (matriz) para localizar o laço; um perfil (JFR/async-profiler) confirma.'),
        focus: { view: 'threads', selection: c.lastThreadId, snapshotId: c.lastSnapshot },
      }));
    }
  }

  // Platform rules
  for (const snap of samples) {
    for (const t of snap.threads) {
      const role = classify(t, profileId).role;
      // 9. event loop blocked
      if (role === 'event-loop' && !t.internal) {
        const head = t.frames.slice(0, 10).map((f) => f.raw).join(' ');
        const idle = EVENT_LOOP_IDLE.test(head) || (t.state === 'RUNNABLE' && /select|epoll|poll/i.test(head));
        if (!idle && t.state !== 'RUNNABLE' || (!idle && t.frames.some((f) => /Thread\.sleep|Object\.wait|LockSupport\.park|socketRead|SocketInputStream|jdbc/i.test(f.raw)))) {
          out.push(mk('event-loop-bloqueado', `${snap.id}-${t.id}`, {
            status: 'hipótese',
            claim: tr`Thread de event loop "${t.name}" está ${t.state} fora do seletor: requisições desse loop esperam enquanto ela não volta.`,
            evidence: [tref(t, snap)],
            searchedNotFound: [],
            falsifier: tr('Em outra amostra a mesma thread está no seletor (epoll/select), indicando bloqueio momentâneo.'),
            limits: [tr('O papel "event loop" vem do perfil e do nome da thread (classificação, não fato).'), tr`Código envolvido (frames observados): ${top(t, 4).join(' ← ')}.`],
            nextStep: tr('Mova a chamada bloqueante para um scheduler/pool próprio (ex.: boundedElastic) e confirme com nova amostra.'),
            focus: { view: 'threads', selection: t.id, snapshotId: snap.id },
          }));
        }
      }
      // 12. Finalizer busy
      if (/^Finalizer( thread)?$/.test(t.name) && !t.internal && !t.idle && !t.frames.slice(0, 6).some((f) => /ReferenceQueue|NativeReferenceQueue|Object\.wait|runFinalization|Finalizer\$FinalizerThread\.run/.test(f.raw) && t.frames.indexOf(f) === 0)) {
        const app = t.frames.find((f) => /\.finalize$/.test(`${f.cls}.${f.method}`));
        if (app || t.state === 'BLOCKED' || t.waitingToLock) {
          out.push(mk('finalizer', `${snap.id}-${t.id}`, {
            status: 'hipótese',
            claim: tr`A thread Finalizer está ocupada${app ? tr` em ${app.text}` : ''} (${t.state}); objetos com finalize() se acumulam enquanto ela não avança.`,
            evidence: [tref(t, snap)],
            falsifier: tr('Em outra amostra o Finalizer está ocioso em ReferenceQueue.remove.'),
            limits: [tr('Sem heap dump não se mede a fila de finalização (java.lang.ref.Finalizer).')],
            nextStep: tr('Conte instâncias de java.lang.ref.Finalizer no histograma ao longo do tempo e revise o finalize() da classe.'),
            focus: { view: 'threads', selection: t.id, snapshotId: snap.id },
          }));
        }
      }
    }
    // 10. single scheduling-1 busy (Spring)
    const sched = snap.threads.filter((t) => /^scheduling-\d+$/.test(t.name));
    if (sched.length === 1 && !sched[0].idle && !sched[0].internal) {
      const t = sched[0];
      out.push(mk('scheduling-unico', `${snap.id}`, {
        status: 'hipótese',
        claim: tr`Só existe "scheduling-1" e ela está ${t.state} executando código: todas as tarefas @Scheduled esperam por ela.`,
        evidence: [tref(t, snap), { kind: 'snapshot', ref: snap.label, snapshotId: snap.id, note: tr('nenhuma scheduling-2..n') }],
        searchedNotFound: [tr('Outras threads scheduling-N.')],
        falsifier: tr('Um pool de agendamento com mais threads (spring.task.scheduling.pool.size > 1) ou scheduling-1 ociosa em DelayedWorkQueue.take.'),
        limits: [tr('Vale para o TaskScheduler padrão do Spring; agendadores próprios usam outros nomes.'), tr`Código envolvido (frames observados): ${top(t).join(' ← ')}.`],
        nextStep: tr('Confira a duração das tarefas @Scheduled e o tamanho do pool de agendamento.'),
        focus: { view: 'threads', selection: t.id, snapshotId: snap.id },
      }));
    }
    // 13. class initialization waits
    const ci = snap.threads.filter((t) => /Class initialization monitor|ClassInitializationLock/i.test(t.stateDetail || '') || t.waitingClassInit
      || (t.waitingOn && /ClassInitializationLock|initializationLock/i.test(t.waitingOn.cls || ''))
      || (t.waitingToLock && /ClassInitializationLock|initializationLock/i.test(t.waitingToLock.cls || '')));
    const ciJ9 = snap.javacore ? snap.javacore.classInitWaits : [];
    if (ci.length || ciJ9.length) {
      const names = [...new Set([...ci.map((t) => t.name), ...ciJ9.map((w) => w.thread)])];
      const initing = snap.threads.filter((t) => t.frames.some((f) => f.method === '<clinit>'));
      out.push(mk('class-init', snap.id, {
        status: 'observação',
        claim: tr`${names.length} thread(s) esperam a inicialização de uma classe${initing.length ? tr`; "${initing[0].name}" está dentro de <clinit>` : ''}.`,
        evidence: [...names.slice(0, 5).map((n) => ({ kind: 'thread', ref: n, snapshotId: snap.id })), ...initing.slice(0, 2).map((t) => tref(t, snap))],
        searchedNotFound: initing.length ? [] : [tr('Thread executando <clinit> (pode ter terminado com erro: classe fica inutilizável).')],
        falsifier: tr('Em outra amostra as threads seguiram adiante (inicialização lenta, não travada).'),
        limits: [tr('Inicializador estático que depende de outra classe em inicialização pode formar ciclo sem aparecer como deadlock.')],
        nextStep: tr('Abra a thread em <clinit> e veja o que o inicializador estático aguarda (I/O, outra classe, lock).'),
        focus: { view: 'threads', selection: initing[0]?.id || '', snapshotId: snap.id },
      }));
    }
    // pool saturation only with a capacity signal
    for (const [pool, cap] of Object.entries(poolCapacity)) {
      const ts = snap.threads.filter((t) => t.pool === pool);
      if (ts.length >= cap && ts.every((t) => !t.idle)) {
        out.push(mk('pool-saturado', `${snap.id}-${pool}`, {
          status: 'observação',
          claim: tr`Pool "${pool}" com ${ts.length} threads (capacidade informada: ${cap}) e nenhuma ociosa.`,
          evidence: ts.slice(0, 5).map((t) => tref(t, snap)),
          falsifier: tr('Threads do pool ociosas em outra amostra, ou capacidade real maior que a informada.'),
          limits: [tr('A capacidade foi informada no caso (configure), não lida do dump.')],
          nextStep: tr('Veja em que frames as threads do pool estão e se esperam o mesmo recurso.'),
          focus: { view: 'threads', filter: `pool:${pool}`, snapshotId: snap.id },
        }));
      }
    }
  }

  // 7. histogram growth
  for (const hc of histCompare || []) {
    const grow = hc.rows.filter((r) => r.monotonic && (r.deltaBytes >= 1024 * 1024 || (hc.samples[0].totalBytes && r.deltaBytes / hc.samples[0].totalBytes >= 0.1))).slice(0, 5);
    for (const r of grow) {
      out.push(mk('crescimento', `${hc.key}-${r.cls}`, {
        status: 'observação',
        claim: tr`${r.cls} cresceu ${fmtBytes(r.deltaBytes)} (+${r.deltaInstances} instâncias) em ${hc.samples.length} histogramas, sem recuar.`,
        evidence: hc.samples.map((s) => ({ kind: 'histogram', ref: r.cls, snapshotId: s.id })),
        searchedNotFound: [tr('Quem mantém essas instâncias vivas (só o heap dump responde).')],
        falsifier: tr('Um histograma após GC completo (jmap -histo:live) em que a classe volte ao patamar inicial.'),
        limits: [tr('Bytes rasos: o crescimento retido pode ser maior.'), tr('Histograma sem ":live" inclui lixo ainda não coletado.')],
        nextStep: tr('Gere um heap dump e use "Aprofundar" para ver dominadores e caminho até a raiz dessa classe.'),
        focus: { view: 'memory', filter: r.cls },
      }));
    }
  }

  // Heap (MAT / PHD)
  if (heap) {
    for (const h of heap) {
      for (const d of (h.dominators || []).slice(0, 5)) {
        if (d.pct < 5) continue;
        const thread = d.threadName;
        out.push(mk('retido', `${h.artifactId}-${d.address}`, {
          status: 'observação',
          claim: thread
            ? tr`A thread "${thread}" retém ${fmtBytes(d.retained)} (${d.pct.toFixed(1)}% do heap).`
            : tr`${d.label} retém ${fmtBytes(d.retained)} (${d.pct.toFixed(1)}% do heap)${d.isClass ? tr(' por um campo estático') : ''}; não atribuível a uma thread.`,
          links: thread ? [link('dominates', thread, d.address, 'demonstrado')] : [],
          evidence: [{ kind: 'heap', ref: d.label, note: tr`retido ${d.retained}` }],
          searchedNotFound: thread ? [] : [tr('Thread que domine esse objeto (nenhuma o domina).')],
          falsifier: thread ? tr('Outro heap dump em que a thread terminou e a memória foi liberada sem mudança de código.') : tr('Um heap dump posterior com o mesmo objeto bem menor (cache com limite atingido).'),
          limits: [tr('Retido é calculado sobre o grafo de dominância deste instante.')],
          nextStep: thread ? tr`Clique em "Ver evidência" e, na etapa 5 · Memória, localize as linhas da thread "${thread}" na tabela "Da memória ao código: objetos referenciados por frames"; a coluna "Frame (código envolvido)" mostra o método que referencia cada objeto.` : tr('Clique em "Ver evidência": na etapa 5 · Memória o objeto fica destacado em "Maiores retentores (dominadores)". Se o MAT listou "Suspeitos de vazamento (MAT)", abra o item e veja o caminho mais curto até a raiz.'),
          focus: { view: 'memory', selection: d.address },
        }));
      }
    }
  }
  if (gc && gc.summary && gc.summary.risingFloorAfterFull) {
    out.push(mk('gc-piso', gc.artifactId, {
      status: 'observação',
      claim: tr`O heap após GC completo subiu em ${gc.summary.fullCount} coletas seguidas (piso crescente).`,
      evidence: [{ kind: 'gc', ref: gc.label }],
      falsifier: tr('Um GC completo posterior que volte ao piso inicial.'),
      limits: [tr('Piso crescente é compatível com vazamento e com cache aquecendo.')],
      nextStep: tr('Compare dois heap dumps (diff) separados no tempo.'),
      focus: { view: 'native' },
    }));
  }
  if (nmt && nmt.total && nmt.rows.length) {
    const top1 = nmt.rows.find((r) => r.category !== 'Java Heap');
    if (top1) out.push(mk('nmt', nmt.artifactId, {
      status: 'observação',
      claim: tr`Maior área nativa comprometida (NMT, fora do heap Java): ${top1.category} com ${fmtBytes(top1.committedBytes)} de ${fmtBytes(nmt.total.committedBytes)} no total.`,
      evidence: [{ kind: 'native', ref: top1.category }],
      falsifier: tr('Outra coleta NMT (summary.diff) sem crescimento dessa categoria.'),
      limits: [tr('NMT não cobre memória de bibliotecas nativas externas.'), tr('Uma coleta isolada mostra tamanho, não crescimento.')],
      nextStep: tr('Repita com "jcmd <pid> VM.native_memory summary.diff" após um intervalo.'),
      focus: { view: 'native' },
    }));
  }
  if (nmtCompare && nmtCompare.growing.length) {
    const g = nmtCompare.growing[0];
    out.push(mk('nmt-cresce', nmtCompare.to.artifactId, {
      status: 'observação',
      claim: tr`Entre "${nmtCompare.from.label}" e "${nmtCompare.to.label}", a categoria nativa ${g.category} passou de ${fmtBytes(g.beforeBytes)} para ${fmtBytes(g.afterBytes)} (+${fmtBytes(g.deltaBytes)}).`,
      evidence: nmtCompare.growing.slice(0, 5).map((r) => ({ kind: 'native', ref: r.category, note: `+${r.deltaBytes}` })),
      searchedNotFound: [],
      falsifier: tr('Uma terceira coleta em que a categoria volte ao valor inicial (crescimento transitório).'),
      limits: [tr('Duas coletas mostram variação, não tendência.'), tr('A ordem das coletas é a ordem em que os arquivos foram anexados.')],
      nextStep: tr('Colete mais um NMT após outro intervalo; se continuar crescendo, investigue a categoria (Thread: número de threads; Class/Metaspace: classes carregadas; Internal/Other: buffers diretos).'),
      focus: { view: 'native' },
    }));
  }
  // Many java.util.Timer threads: each Timer owns one thread for its whole life. Dozens usually mean a timer per
  // connection, per request or per redeploy (seen with the DB2 JCC driver: one per XA connection).
  const lastSnap = samples[samples.length - 1];
  if (lastSnap) {
    const timers = lastSnap.threads.filter((t) => t.frames.some((f) => f.cls === 'java.util.TimerThread'));
    if (timers.length >= TIMER_THREADS_MIN) {
      const deep = (heap || []).some((h) => h.format !== 'phd' && h.capabilities && h.capabilities.retained === 'supported');
      out.push(mk('muitos-timers', lastSnap.id, {
        status: 'observação',
        claim: tr`${timers.length} threads de java.util.Timer vivas na amostra "${lastSnap.label}".`,
        evidence: timers.slice(0, 10).map((t) => tref(t, lastSnap)),
        searchedNotFound: [],
        falsifier: tr('As threads pertencem a timers de vida longa e em número fixo (por exemplo, um por módulo), e o número não cresce em outras amostras ou depois de novos acessos.'),
        limits: [tr('O thread dump não diz quem criou cada Timer; o nome "Timer-N" é genérico.')],
        nextStep: deep
          ? tr('Na vista Memória, rode o exemplo OQL "Timers vivos e quem os referencia" para ver a classe que guarda cada java.util.Timer.')
          : tr('Aprofunde um heap dump e rode o exemplo OQL "Timers vivos e quem os referencia" (vista Memória) para ver a classe que guarda cada java.util.Timer.'),
        focus: { view: 'threads', filter: { q: 'TimerThread' }, snapshotId: lastSnap.id },
      }));
    }
  }
  out.push(...memoryRules(ctx));
  return out;
}
const TIMER_THREADS_MIN = 20;

// Thresholds of the memory and GC rules (also used by the tests).
export const MEM_RULES = {
  heapShareOfLimit: 0.85, // -Xmx above this share of the container limit leaves little room for native memory
  floorShareOfHeap: 0.75, // lowest heap after GC (recent quarter of the log) above this share of the heap size
  gcOverheadPct: 10, // GC pauses above this share of the log period
  gcMinPauses: 20,
  threadGrowthMin: 20, // thread count growth across thread dumps: at least this many threads…
  threadGrowthShare: 0.25, // …and this share of the first count
};

/** Rules that cross memory sources: heap limit vs container limit, heap floor, GC overhead, thread growth. */
export function memoryRules({ samples = [], cross, gc, nmt, javacores = [] }) {
  const out = [];
  const j9 = javacores[javacores.length - 1] || null;
  const jm = (j9 && j9.javacore && j9.javacore.memory) || {};
  const gs = gc && gc.summary ? gc.summary : {};
  const nf = (nmt && nmt.facts) || {};

  // Heap limit and container limit, each from the first source that has it.
  const heapMax = jm.maxHeapBytes != null ? { bytes: jm.maxHeapBytes, src: tr`-Xmx na linha de comando do javacore "${j9.label}"`, ev: { kind: 'native', ref: 'javacore: -Xmx' } }
    : nf.heapReservedBytes != null ? { bytes: nf.heapReservedBytes, src: tr`Java Heap reservado no NMT "${nmt.label}" (= -Xmx)`, ev: { kind: 'native', ref: 'Java Heap' } }
      : gs.heapMaxBytes != null ? { bytes: gs.heapMaxBytes, src: tr`"Heap Max Capacity" no GC log "${gc.label}"`, ev: { kind: 'gc', ref: gc.label } } : null;
  const limit = jm.containerLimitBytes != null ? { bytes: jm.containerLimitBytes, src: tr`limite de memória do cgroup no javacore "${j9.label}"`, ev: { kind: 'native', ref: 'cgroup: Memory Limit' } }
    : gs.containerLimitBytes != null ? { bytes: gs.containerLimitBytes, src: tr`"Memory Limit is" no GC log "${gc.label}"`, ev: { kind: 'gc', ref: gc.label } } : null;
  if (heapMax && limit) {
    const share = heapMax.bytes / limit.bytes;
    const nonHeap = nf.nonHeapCommittedBytes != null ? nf.nonHeapCommittedBytes : null;
    const over = share >= 1;
    const tight = !over && (share >= MEM_RULES.heapShareOfLimit || (nonHeap != null && heapMax.bytes + nonHeap > limit.bytes));
    if (over || tight) {
      const left = limit.bytes - heapMax.bytes;
      out.push(mk('xmx-limite', 'heap-container', {
        status: 'observação',
        claim: over
          ? tr`O heap pode crescer até ${fmtBytes(heapMax.bytes)}, mas o contêiner tem ${fmtBytes(limit.bytes)} de memória: o limite do heap sozinho é ${Math.round(share * 100)}% do limite do contêiner, antes de contar a memória nativa da JVM.`
          : tr`O heap pode crescer até ${fmtBytes(heapMax.bytes)} (${Math.round(share * 100)}% do limite de ${fmtBytes(limit.bytes)} do contêiner); sobram ${fmtBytes(left)} para a memória nativa da JVM${nonHeap != null ? tr`, que hoje já usa ${fmtBytes(nonHeap)} (NMT)` : ''}.`,
        evidence: [{ ...heapMax.ev, note: `${fmtBytes(heapMax.bytes)} — ${heapMax.src}` }, { ...limit.ev, note: `${fmtBytes(limit.bytes)} — ${limit.src}` }],
        falsifier: tr('O limite do contêiner em produção é outro (o artefato foi coletado em outro ambiente), ou o heap nunca passa de uma fração do -Xmx durante toda a carga.'),
        limits: [tr('-Xmx é o máximo que o heap pode crescer, não o uso atual: o kernel só mata o processo se heap + memória nativa realmente passarem do limite.'), tr('Quando o limite é atingido, o OOM killer encerra o processo sem OutOfMemoryError e sem heap dump.')],
        nextStep: tr('Dimensione o -Xmx abaixo do limite do contêiner, deixando espaço para a memória nativa (threads, classes, JIT, GC, buffers diretos) — por exemplo -XX:MaxRAMPercentage=75 —, e confira a ocupação real com um GC log.'),
        focus: { view: 'native' },
      }));
    }
  }

  // The container already reached (or approached) its memory limit (OpenJ9 javacore, cgroup section).
  if (jm.containerLimitBytes != null && (jm.containerLimitReached > 0 || jm.containerLimitApproached > 0 || (jm.containerUsageBytes != null && jm.containerUsageBytes >= 0.9 * jm.containerLimitBytes))) {
    const parts = [];
    if (jm.containerLimitReached > 0) parts.push(tr`atingiu o limite ${jm.containerLimitReached} vez(es)`);
    if (jm.containerLimitApproached > 0) parts.push(tr`chegou perto dele ${jm.containerLimitApproached} vez(es)`);
    if (jm.containerUsageBytes != null) parts.push(tr`usa ${fmtBytes(jm.containerUsageBytes)} (${Math.round((jm.containerUsageBytes / jm.containerLimitBytes) * 100)}%)`);
    out.push(mk('cgroup-limite', j9.id, {
      status: 'observação',
      claim: tr`O contêiner, com limite de ${fmtBytes(jm.containerLimitBytes)}, ${trAnd(parts)}, segundo o javacore "${j9.label}".`,
      evidence: [{ kind: 'native', ref: 'cgroup: Memory Limit', snapshotId: j9.id }],
      falsifier: tr('Um javacore posterior com os contadores zerados e o uso bem abaixo do limite.'),
      limits: [tr('O uso do cgroup inclui o cache de arquivos do kernel, que pode ser liberado; os contadores são acumulados desde que o contêiner começou.')],
      nextStep: tr('Compare o uso do contêiner com heap + memória nativa da JVM (Heap vs. nativo) e verifique se houve reinícios por OOM killer (exit code 137).'),
      focus: { view: 'native' },
    }));
  }

  // Heap floor close to the heap size: the live set barely fits.
  if (gs.recentFloorBytes != null && gs.recentHeapBytes && gs.count >= MEM_RULES.gcMinPauses) {
    const share = gs.recentFloorBytes / gs.recentHeapBytes;
    if (share >= MEM_RULES.floorShareOfHeap) {
      out.push(mk('heap-perto-limite', gc.artifactId, {
        status: 'observação',
        claim: tr`Nas últimas ${gs.recentCount} pausas do GC log, o heap nunca ficou abaixo de ${fmtBytes(gs.recentFloorBytes)} depois de um GC: ${Math.round(share * 100)}% do tamanho do heap (${fmtBytes(gs.recentHeapBytes)}). Sobra pouco espaço entre um GC e o próximo.`,
        evidence: [{ kind: 'gc', ref: gc.label, note: tr`piso ${fmtBytes(gs.recentFloorBytes)} de ${fmtBytes(gs.recentHeapBytes)}` }],
        falsifier: tr('Um período posterior do log com o piso bem mais baixo (pico de carga transitório), ou um heap maior em que o piso não acompanha o tamanho.'),
        limits: [tr('O piso mede o que sobreviveu ao GC naquele momento; GCs jovens podem deixar lixo da geração velha ainda não coletado.'), tr('Um conjunto vivo grande pode ser legítimo (cache dimensionado); o problema é o pouco espaço livre.')],
        nextStep: tr('Veja o gráfico em Heap vs. nativo; se o piso for estável, aumente o heap ou reduza o conjunto vivo (caches); se subir, investigue retenção com dois heap dumps.'),
        focus: { view: 'native' },
      }));
    }
  }

  // Share of the log period spent in GC pauses.
  if (gs.gcOverheadPct != null && gs.gcOverheadPct >= MEM_RULES.gcOverheadPct && gs.count >= MEM_RULES.gcMinPauses) {
    out.push(mk('gc-sobrecarga', gc.artifactId, {
      status: 'observação',
      claim: tr`As pausas de GC somam ${gs.gcOverheadPct}% do período do log (${Math.round(gs.totalPauseMs)} ms em ${gs.spanS} s, ${gs.count} pausas).`,
      evidence: [{ kind: 'gc', ref: gc.label, note: tr`${gs.count} pausas` }],
      falsifier: tr('Um log mais longo, na mesma carga, com a sobrecarga bem menor (o trecho coletado era um pico).'),
      limits: [tr('Conta só as pausas (stop-the-world); o trabalho concorrente do GC também consome CPU e não entra na conta.'), tr('Logs curtos exageram ou escondem a sobrecarga.')],
      nextStep: tr('Veja se o piso do heap está perto do tamanho (heap pequeno para o conjunto vivo) ou se a alocação é muito alta; um perfil de alocação (JFR) mostra quem aloca.'),
      focus: { view: 'native' },
    }));
  }

  // Thread count growing across thread dumps (thread leak).
  if (cross && cross.threadCounts && cross.threadCounts.length >= 2) {
    const c = cross.threadCounts;
    const rising = c.every((n, i) => !i || n >= c[i - 1]);
    const delta = c[c.length - 1] - c[0];
    if (rising && delta >= MEM_RULES.threadGrowthMin && delta >= c[0] * MEM_RULES.threadGrowthShare) {
      const byId = new Map(samples.map((s) => [s.id, s]));
      const first = byId.get(cross.samples[0].id);
      const last = byId.get(cross.samples[cross.samples.length - 1].id);
      const group = (s) => { const m = new Map(); for (const t of (s ? s.threads : [])) { const k = t.name.replace(/[-_#\s]*\d+$/, '') || t.name; m.set(k, (m.get(k) || 0) + 1); } return m; };
      const g0 = group(first); const g1 = group(last);
      const grew = [...g1].map(([k, n]) => ({ k, n0: g0.get(k) || 0, n })).filter((x) => x.n > x.n0).sort((a, b) => (b.n - b.n0) - (a.n - a.n0)).slice(0, 3);
      out.push(mk('threads-crescem', cross.samples[cross.samples.length - 1].id, {
        status: 'observação',
        claim: tr`O número de threads subiu de ${c[0]} para ${c[c.length - 1]} em ${c.length} thread dumps (${c.join(' → ')})${grew.length ? tr`; o que mais cresceu: ${grew.map((x) => `"${x.k}" ${x.n0} → ${x.n}`).join(', ')}` : ''}.`,
        evidence: grew.map((x) => ({ kind: 'thread', ref: x.k, snapshotId: last && last.id, note: `${x.n0} → ${x.n}` })),
        falsifier: tr('Um thread dump posterior com o número de threads de volta ao inicial (pico de carga atendido por um pool que encolhe).'),
        limits: [tr('Pools crescem legitimamente sob carga até o máximo configurado; vazamento é crescer sem parar.'), tr('Threads são agrupadas pelo nome sem o número final.')],
        nextStep: tr('Abra Threads no último dump e filtre pelo nome que mais cresceu: veja quem cria essas threads (o fundo da stack) e se elas terminam. Um NMT em dois momentos mostra a memória das pilhas crescendo.'),
        focus: { view: 'threads', snapshotId: last && last.id },
      }));
    }
  }
  return out;
}

export function fmtBytes(n) {
  if (n == null || Number.isNaN(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GiB';
  if (a >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MiB';
  if (a >= 1024) return (n / 1024).toFixed(1) + ' KiB';
  return n + ' B';
}
