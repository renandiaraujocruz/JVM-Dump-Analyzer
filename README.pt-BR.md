# JVM Dump Analyzer (canvas)

**Português** · [English](README.md)

Canvas do Copilot para analisar artefatos de JVMs HotSpot e OpenJ9: thread dumps (jstack, jcmd, kill -3), javacores, histogramas de classes, GC log, NMT, JSON do `Thread.dump_to_file` e heap dumps (HPROF e PHD).
O usuário ou o agente anexam os arquivos; a análise roda localmente e os resultados ficam guardados por caso.
As vistas foram pensadas para que o usuário chegue, **só pelo canvas**, ao mesmo entendimento que o agente.

Funciona sozinho e não depende da skill `spec-council`. O pacote de evidências exportado pode ser entregue a ela.

## O que a ferramenta identifica

Cada item abaixo tem um caso pronto em [`examples/`](examples/README.pt-BR.md), com artefatos reais e um passo a passo.

### Achados automáticos

As regras em `analysis/rules.mjs` geram achados sozinhas. Cada um diz o que foi observado, o que se procurou e não se achou, o que o refutaria e seus limites.

**Travamentos e locks** (thread dumps ou javacores)
1. **Deadlock declarado pela JVM**, com as threads envolvidas e em quantas amostras ele aparece.
2. **Ciclo de espera inferido**: threads que esperam umas pelas outras sem a JVM ter declarado deadlock (hipótese).
3. **Contenção de lock**: N threads esperando um monitor ou sincronizador, com a thread que detém o lock e o que ela está executando.
4. **Log serializando a aplicação**: a disputa envolve frames de logging, como um appender síncrono (hipótese).
5. **Espera sem detentora conhecida**: várias threads esperam um lock que nenhuma thread aparece detendo. Costuma ser dump sem `-l` ou lock já liberado. Quando o dump já tem `-l`, o próximo passo deixa de pedir `jstack -l`.
6. **Espera na inicialização de classe**: threads presas aguardando um `<clinit>`, com a thread que está dentro dele.

**Threads e CPU** (duas ou mais amostras)

7. **Stack repetida**: a mesma thread com a mesma stack em amostras seguidas, o que indica thread presa ou laço quente. Threads executando, threads de atendimento e threads esperando um lock que outra thread detém geram um achado cada; threads que só esperam (agendadores, timers, daemons de manutenção) viram uma única observação agrupada. Formas ociosas (seletores NIO que detêm os próprios monitores, acceptors em `socketAccept`, `TimerThread` do JDK 8 e workers `EnhancedQueueExecutor` do JBoss esperando trabalho) não contam, a menos que outra thread espere um lock que elas detêm.
8. **Consumo de CPU**: threads com ΔCPU alto (200 ms ou mais) entre a primeira e a última amostra.
9. **Event loop bloqueado** (Netty/Reactor/WebFlux): uma thread de event loop fora do seletor, executando algo bloqueante (hipótese).
10. **Finalizer ocupado**: objetos com `finalize()` se acumulando (hipótese).
11. **Agendador do Spring com uma thread só**: só existe a `scheduling-1`, ocupada, e todas as tarefas `@Scheduled` esperam por ela (hipótese).
12. **Pool saturado**: todas as threads do pool ocupadas. Só aparece quando você informa a capacidade do pool no caso.

**Memória**

13. **Classe crescendo sem recuar**: entre histogramas, uma classe cresce 1 MiB ou mais (ou 10% ou mais do total) e nunca volta. É candidata a vazamento.
14. **Grande retentor**: um objeto segura 5% ou mais do heap. O achado diz se ele está preso a uma thread ou a um campo estático (precisa de heap dump HPROF analisado pelo MAT).
15. **Piso após Full GC subindo**: o heap que sobra depois de cada Full GC aumenta continuamente, sinal clássico de vazamento (precisa de GC log).
16. **Maior área de memória nativa** fora do heap Java (precisa de NMT).
17. **Memória nativa crescendo** entre duas coletas de NMT (por exemplo Thread, Class/Metaspace ou Internal).
18. **Heap perto do seu tamanho**: no último quarto do GC log, o heap nunca fica abaixo de 75% do seu tamanho depois de um GC, então sobra pouco espaço entre as coletas (precisa de GC log).
19. **Sobrecarga de GC**: as pausas de GC somam 10% ou mais do período coberto pelo GC log.
20. **Número de threads crescendo** entre thread dumps (em 20 threads e 25% ou mais), com os nomes de threads que mais cresceram. É candidato a vazamento de threads.
21. **Vazamento de class loader**: aparece como memória nativa crescendo na categoria *Class* (achado 17), ao lado do número de classes carregadas em Heap vs. nativo.
22. **`-Xmx` acima ou perto do limite do contêiner**: o heap pode crescer até 85% ou mais da memória do contêiner (ou heap + memória nativa já passam dela), então o kernel pode matar o processo sem OutOfMemoryError. O limite vem da seção cgroup do javacore ou do GC log (`-Xlog:os+container`); o `-Xmx`, do javacore, do NMT ou do GC log (`Heap Max Capacity` no JDK 17+, `-XX:MaxHeapSize` no cabeçalho do JDK 8).
23. **Contêiner no limite de memória**: os contadores do cgroup no javacore dizem que o contêiner atingiu ou chegou perto do limite, ou que o uso está em 90% ou mais dele (sem caso de exemplo: os contadores só mudam quando o limite é atingido).
24. **Muitos timers**: 20 ou mais threads de `java.util.Timer` vivas na última amostra. Cada Timer tem uma thread pela vida inteira; dezenas costumam indicar um timer por conexão, requisição ou redeploy. O próximo passo aponta o exemplo OQL "Timers vivos e quem os referencia".

### O que as vistas ajudam a investigar

- **Quem retém memória e em qual código**: em "Da memória ao código" você segue objeto → frame → thread.
- **Heap perto do limite**: compara heap em uso, comprometido e `-Xmx`, e mostra o gráfico do heap antes e depois de cada GC.
- **O processo cresce mas o heap não**: Heap vs. nativo separa o heap Java da memória nativa da JVM e mostra o que fica de fora (JNI, glibc).
- **Sobrecarga de GC**: tempo em pausa, pausas longas e Full GCs frequentes.
- **Vazamentos de threads e de classloader**: contagens de threads e de classes carregadas lado a lado, nas amostras e nas coletas de NMT.
- **Limites do contêiner**: a seção cgroup do javacore ao lado dos números do heap.
- **Onde as threads se concentram**: flame graph e agrupamento por stack.
- **Gargalos por papel de thread**: workers HTTP, executores e pools de JDBC, classificados pelos perfis de JBoss EAP, WebSphere, Spring Boot ou genérico.

### Limites

- Uma amostra só não separa uma espera momentânea de um travamento. Para isso são precisos 3 dumps com 5 a 10 s de intervalo.
- PHD (OpenJ9) não tem referências, então não mostra memória retida nem liga objetos a threads.
- NMT não enxerga memória de bibliotecas nativas.
- As regras geram observações e hipóteses, nunca confirmações. Confirmar depende de você, a partir da evidência.

## Onde fica

| Item | Local |
|---|---|
| Extensão | `<copilot-home>/extensions/jvm-dump-analyzer/` (`<copilot-home>` = `COPILOT_HOME` ou `~/.copilot`) |
| Dados privados | `<copilot-home>/extension-data/jvm-dump-analyzer/` (casos, resultados, fila, painéis, registro) |
| Originais anexados por caminho | onde já estão; são lidos sem alteração e nada é gravado ao lado deles |

A extensão só inicia quando o canvas é aberto pela primeira vez ou quando uma de suas ações é chamada (`extension.json`).

## Instalação

Clone o repositório na pasta de extensões do Copilot e recarregue as extensões (ou reinicie o Copilot):

```powershell
git clone https://github.com/renandiaraujocruz/JVM-Dump-Analyzer "$env:USERPROFILE\.copilot\extensions\jvm-dump-analyzer"   # Windows
```
```sh
git clone https://github.com/renandiaraujocruz/JVM-Dump-Analyzer ~/.copilot/extensions/jvm-dump-analyzer               # Linux / macOS
```

Se `COPILOT_HOME` estiver definido, use `$COPILOT_HOME/extensions/jvm-dump-analyzer`. Não há dependências para instalar: o runtime do Copilot fornece o SDK. A análise profunda usa Docker ou, para PHD, um jdmpview local configurado pelo usuário. Para atualizar, rode `git pull` na mesma pasta.

## Fluxo na interface

1. **Artefatos**: duas formas de adicionar arquivos. **Enviar arquivos** (arrastar ou escolher; o canvas guarda uma cópia) funciona em qualquer ambiente, sem configurar nada. **Usar de uma pasta do seu computador** navega pelas pastas permitidas, mostra o tipo detectado de cada arquivo e anexa os marcados sem copiá-los — o melhor para heap dumps grandes. Os formatos de texto são triados na hora; heap dumps têm o botão **Aprofundar**. Relatórios que o Eclipse MAT já gerou (os `.zip` de Leak Suspects, System Overview, Top Components ou outro relatório HTML do MAT) também podem ser anexados: o canvas lê o texto de cada seção, mascarado, sem precisar do `.hprof`. Qualquer outro `.zip` precisa ser extraído antes.
   No **Aprofundar** de um HPROF, escolha o **modo do MAT**: **rápido** (padrão) gera só o que o canvas consulta (histograma, dominadores, threads e objetos referenciados por frames); **completo** acrescenta os relatórios padrão do MAT. Referência medida: dump de 1,7 GB com 22 milhões de objetos, cerca de 6 min no rápido (Xmx 2g) e cerca de 19 min com os relatórios padrão (Xmx 8g). O completo sugere Xmx de 2,5× o dump (o rápido, 1,2×): com 2g os relatórios padrão desse dump não terminaram em 35 min; com 4g e os índices reaproveitados, levaram 23 min, 16 deles no Top Components. Pedir o completo depois do rápido reaproveita os índices e não reindexa.
2. **Visão geral**: o que sabemos, o que não sabemos, o que estes artefatos não dizem e o próximo passo. Mostra também amostras, cobertura e perfil de plataforma (JBoss EAP, WebSphere, Spring Boot ou genérico).
3. **Threads**: filtros, ordenação, busca dentro das stacks e agrupamento por stack. O detalhe da thread traz os frames, os locks, os elos e a mesma thread nas outras amostras.
4. **Locks**: grafo e tabela. Separa o deadlock declarado pela JVM do ciclo inferido.
5. **Memória**: classes (com Δ entre histogramas), dominadores e **da memória ao código** (objeto → frame → thread, com elo tipado). **Relatórios do MAT** mostra as seções dos relatórios importados ou gerados no modo completo; seções que podem citar linha de comando, propriedades de sistema ou conteúdo de Strings ficam fechadas, marcadas como sensíveis e não vão para o agente. **Consulta OQL** consulta os objetos do heap com a linguagem do MAT (ver [Consultas OQL](#consultas-oql)).
6. **Achados**: todos seguem o mesmo contrato de evidência. Têm revisão, **Ver evidência** e exportação.

Vistas extras:
- **Matriz thread × amostra**
- **Flame graph** (top-down e bottom-up)
- **Heap vs. nativo**: números-chave por fonte (heap dump, histograma, thread dump, GC log, NMT, javacore), heap em uso × comprometido × limite, composição do NMT, leituras cruzadas, variação entre coletas NMT, pausas de GC e o que os artefatos do caso não medem, com os comandos de coleta. Coletas NMT são ordenadas pela data de modificação do arquivo. GC log: log unificado do JDK 9+ (`-Xlog:gc`, inclusive G1 com várias causas entre parênteses) e formato do JDK 8 (`-Xloggc` com `-XX:+PrintGCDetails` e `-XX:+PrintGCDateStamps` e/ou `-XX:+PrintGCTimeStamps`; Parallel, CMS e G1, inclusive detalhes do G1 em várias linhas e números com vírgula decimal). No JDK 8, initial mark e remark entram no tempo de pausa, mas não no gráfico do heap; fases concorrentes ficam de fora; com só a data, o tempo conta a partir da primeira pausa; o `-Xmx` vem de `-XX:MaxHeapSize` na linha «CommandLine flags»; NMT: `summary` e `summary.diff`.
- **Configurações** (onde o canvas está rodando, pastas permitidas, Xmx do MAT, limite de upload, idioma, saúde do ambiente, casos e registro)

Todo campo tem um ⓘ. Passar o mouse mostra o resumo; clicar mostra o detalhe (o que é, como ler, valor esperado, armadilha, fonte e o que o dado **não** prova). Os textos ficam em `ui/help.pt-BR.json` e `ui/help.en.json`.

Tabelas, grafo de locks, matriz, flame graph, gráfico de GC e blocos de texto têm o botão **⤢ Expandir**, que abre o painel em tela cheia. Para fechar, use **Fechar** ou Esc. O painel continua expandido depois de ordenar ou filtrar.

Threads, locks, objetos e classes citados numa vista levam à vista que os explica: um endereço de lock abre o lock em **Locks**, um objeto do heap abre em **Memória** (preenchendo **Buscar no heap**), uma classe filtra a tabela de classes e uma thread abre o detalhe dela. Threads do heap dump se ligam às amostras só pelo nome; quando o nome não está na amostra, o canvas avisa em vez de abrir outra thread.

As colunas de todas as tabelas podem ser redimensionadas: arraste a borda direita do cabeçalho, ou dê foco na alça e use ←/→ (16 px por toque). Duplo clique na alça devolve a tabela às larguras automáticas. As larguras valem por vista e tabela enquanto o canvas estiver aberto, inclusive após paginar, filtrar ou trocar de vista. As tabelas são paginadas com números de página; trocar de página nas tabelas do heap recarrega só aquela tabela, sem mover a janela.

Em painéis estreitos, as setas nas extremidades percorrem o menu horizontal. Os detalhes de threads sobrepõem parte da vista, sem bloquear a seleção de outras linhas na faixa restante. Buscas mantêm o foco e a posição do cursor nas atualizações.

- **Grafo de locks:** zoom −/+, legenda clicável e limite de 80, 200, 500 ou todos os nós de cada tipo. Ciclos e locks disputados têm prioridade; os totais informam threads, locks e conexões ocultos por filtro ou corte. O limite pode esconder evidências: selecione **todos** e reative a legenda para uma visão sem cortes. A tabela tem filtros independentes por coluna, combinados antes da paginação.
- **Matriz:** busca por thread/frame, filtro de pool e mesma stack, legenda de estados clicável, zoom e limite de 100, 400, 1000 ou todas as threads. Os filtros são aplicados ao conjunto completo, antes do corte visual.
- **Flame graph:** largura selecionável com rolagem horizontal, botão **Pilha pai**, caminho clicável de ancestrais e reset completo. A largura conta threads, não tempo de CPU.
- **Contêiner:** memória em bytes também aparece em unidades legíveis, preservando o valor original e marcadores de ausência de limite.

O tema segue o do VS Code (claro, escuro ou alto contraste), por isso não há botão de tema.

### Idiomas (i18n)

O canvas e os textos do servidor (achados das regras, visão geral, notas, erros e respostas ao agente) estão em **português (pt-BR)** e **inglês (en)**. Por padrão o idioma segue o do VS Code; idiomas sem tradução usam inglês. Em **Configurações → Idioma** dá para fixar um idioma; a escolha vale também para o que o agente recebe.

Como funciona:
- A chave de tradução é o próprio texto em português (estilo gettext); valores entram como `{0}`, `{1}`. No canvas: `_t('Texto')` ou ``_t`Texto com ${valor}` ``. No servidor: `tr` com a mesma sintaxe (`i18n/server.mjs`).
- No servidor, `tr` cria mensagens traduzidas só na hora de responder, no idioma de cada requisição (cabeçalho `X-JDA-Locale`). Assim o modelo do caso, que fica em cache, serve aos dois idiomas, e os achados aparecem traduzidos inclusive em casos antigos.
- Arquivos gravados em disco ficam sempre em pt-BR. Ao ler resultados de análise, frases fixas conhecidas voltam a ser traduzíveis.
- Catálogos: `i18n/en.json` (interface e servidor) e `ui/help.<idioma>.json` (ajuda ⓘ).
- Nomes de thread, frames, classes e o conteúdo dos dumps nunca são traduzidos.

Para acrescentar um idioma: inclua o código em `LOCALES`, `LOCALE_NAMES` e `normalizeLocale` (`i18n/core.mjs`), crie `i18n/<código>.json` com as mesmas chaves de `en.json`, crie `ui/help.<código>.json` e libere os dois arquivos nas listas `STATIC`/`I18N_STATIC` de `app/http.mjs`. Chave sem tradução cai no português.

### Perguntas e respostas guiadas

Use **Perguntar ao agente** no canto inferior do canvas. O botão envia sua pergunta à conversa que abriu o painel, via `session.send` do Copilot SDK. Há aviso de consumo de modelo antes do envio. O contexto automático contém apenas IDs de caso, painel, vista, amostra e seleção — não HTML, capturas de tela, valores revelados ou configurações. A pergunta passa pelo mascaramento; ainda assim, não cole segredos.

O agente responde pela ação **`present_answer`**, com `caseId`, `questionId`, `answer` e `steps`. Cada etapa informa `view`, `target`, `text` e, quando necessário, `ref`, `snapshotId`, `frameIndex` (a partir de zero) ou `expand`. Os alvos são semânticos: grafo/tabela de locks, tabela de threads, matriz, flame graph, resumo de memória, limites do contêiner, thread, lock, achado ou frame. `panel` usa o título exato de um painel; `control` usa o rótulo acessível exato. Não são aceitos seletores CSS ou scripts.

O canvas navega, rola até o alvo e desenha um destaque sem bloquear os cliques. O guia começa na primeira etapa, **pausado**. Use **Anterior/Próxima**, **Reproduzir**, **Pausar**, **Retomar etapa** e **Parar guia**. A reprodução espera `durationMs` por etapa (padrão 7 s; 2–60 s), pausa ao ocultar o canvas ou explorar a vista e termina na última etapa. Alvos indisponíveis geram aviso e pausa. Respostas sem percurso usam `steps: []`.

A última pergunta e apresentação de cada caso/painel ficam em `extension-data/jvm-dump-analyzer/cases/<caseId>/assistance/<instanceId>.json`, com escrita atômica e bloqueio. Uma nova pergunta substitui a anterior naquele caso/painel; respostas correlacionadas a perguntas antigas ou de outro painel são rejeitadas. Reabrir o painel conserva a resposta e reinicia a apresentação pausada, sem reiniciar automaticamente o percurso. Descartar o caso também remove suas perguntas e respostas, dentro da prévia e confirmação existentes. Esta integração usa somente o contrato do Copilot SDK; um navegador avulso sem sessão conectada informa erro, sem fingir que enviou.

## Ações do agente

| Ação | O que faz |
|---|---|
| `create_case` | Cria um caso |
| `list_cases` | Lista os casos |
| `add_artifact` | Anexa um arquivo por caminho, somente dentro das pastas permitidas pelo usuário |
| `analyze` | `triagem` (imediata) ou `aprofundar` (MAT); para HPROF, `matMode` `rapido` (padrão) ou `completo` |
| `run_oql` | Enfileira uma consulta OQL sobre um HPROF já aprofundado (sem reindexar) |
| `get_oql` | Lista as consultas OQL do caso e os exemplos; com `jobId`, o resultado paginado na projeção do agente |
| `get_status` | Estado dos artefatos e jobs do caso |
| `get_overview` | Visão geral do caso |
| `query` | Consultas: `threads`, `stacks`, `locks`, `classes`, `findings`, `links`, `dominators`, `objects`, `paths`, `native` (heap vs. memória nativa, mesmo conteúdo da vista), `matreport` (seções dos relatórios do MAT; as sensíveis vêm só com o título) |
| `get_thread` | Detalhe de uma thread |
| `focus` | Leva o painel do usuário à evidência |
| `present_answer` | Mostra uma resposta e um percurso de destaques pausado; permite navegação visual guiada |
| `add_finding` | Registra um achado; exige `claim`, `status`, `links`, `evidence`, `searchedNotFound`, `falsifier`, `limits` e `nextStep` |
| `request_discard` | Cria **só a prévia** do descarte |
| `export_evidence` | Gera Markdown + JSON mascarado |
| `configure` | Título, descrição, perfil e capacidade de pools |

Pelas ações, o agente recebe apenas metadados por allowlist:
- **recebe:** classes, contagens, bytes, estados, frames de método e nomes de thread saneados e mascarados;
- **nunca recebe:** literais de String, propriedades de sistema, ENVINFO, caminhos de arquivo nem texto bruto dos dumps. Em resultados OQL, só passam números, endereços (`0x…`) e nomes de classe do heap (ou de um pacote que ele contém); qualquer outro valor chega como `«texto omitido»`. Em relatórios do MAT, rótulos como `java.lang.String @ 0x… <valor>` perdem o valor.

**Revelar** valores sem máscara só funciona no navegador. O resultado não é salvo e fica registrado no log do caso.

## Segurança e limites conhecidos

- **Servidor e credencial:** o servidor HTTP escuta só em `127.0.0.1`, em porta efêmera. A URL não carrega credencial: a página inicial define um cookie `HttpOnly; SameSite=Strict` com o token do processo. Toda chamada `/api` exige esse cookie, toda mutação exige `Origin` igual e cabeçalhos `Host` estranhos são recusados.
- **Ações destrutivas:** descartar e revelar exigem um nonce de uso único, obtido pela própria página.
- **Modelo de ameaça:** a proteção é contra páginas web e outros sites. Um processo local do mesmo usuário consegue ler os dados em disco e falar com o servidor. Este produto **não** promete que "nada sai da máquina": o que o agente recebe vai para o modelo que você usa no Copilot.
- **Descarte:** prévia, depois clique de confirmação na interface, depois execução no servidor. Só remove o que o produto criou; originais referenciados por caminho ficam.
- **Escrita em disco:** atômica, com marcador de formato e versão. Arquivo corrompido gera erro e nunca é sobrescrito.

## Motor de heap (Eclipse MAT via Docker)

Por padrão, a análise profunda usa um contêiner: MAT 1.17 para HPROF e jdmpview para PHD. O contêiner monta o dump só para leitura e trabalha na pasta privada do caso. Antes de começar, o preflight mede disco, memória do Docker e RAM; fora do orçamento, o job não inicia e a interface mostra os números.

A imagem é construída automaticamente na primeira análise profunda, a partir de `heap/docker/`. Base: `ibm-semeru-runtimes:open-21-jdk`. O build baixa o MAT 1.17.0 de `download.eclipse.org` e confere o sha256 fixado; só ele usa a rede. A tag é `jda-mat:1.17-<hash dos arquivos do contexto>`, de modo que editar um script gera uma imagem nova. Quando só os scripts mudam e já existe uma imagem do motor com o mesmo MAT (rótulo `jda.mat` com o sha256, ou uma `jda-mat:1.17-*` anterior), a nova imagem é montada sobre ela copiando só os scripts, em segundos e sem rede: útil atrás de proxies que interceptam TLS, onde o download do MAT falha (`curl` código 60). Os jobs rodam com `--network none`. A imagem atende apenas amd64.

Conteúdo de `heap/docker/`:
- `run-mat.sh <hprof> <xmx> [rapido|completo]`: abre o HPROF uma vez com o relatório Spec `jda.xml` (histograma, dominadores, threads, suspeitos) e grava `report.zip` e `heap.threads`. Em seguida faz uma consulta OQL dos objetos locais de cada frame, reaproveitando os índices, e grava `locals.csv`. No modo `completo`, gera ainda `org.eclipse.mat.api:suspects`, `overview` e `top_components` em `/out/reports`. Os índices do MAT ficam em `/out/work`, dentro da pasta do caso, e **são mantidos entre análises da mesma revisão** do arquivo (refazer, trocar de modo e OQL não reindexam).
- Índices ao lado do dump: se a pasta do `.hprof` já tiver os índices de uma execução anterior do MAT (`<nome>.index`, `<nome>.a2s.index`, …, `<nome>.threads`) mais novos que o dump, eles são copiados para `/out/work` e o MAT pula a indexação. A fase aparece como "reaproveitando os índices existentes" e o resultado registra `reusedIndexes` (`source` ou `previous`).
- `run-oql.sh <hprof> <xmx> <job>`: executa uma consulta OQL sobre os índices em `/out/work` e grava `/out/oql/<job>/result.csv` (ou `error.txt` com as linhas de erro do MAT). As 20 consultas mais recentes de cada heap são mantidas.
- `run-phd.sh` + `phd.cmds`: `jdmpview` com `info class`, que gera `phd-info.txt`.
- Protocolo com a extensão: `JDA-PHASE`, `JDA-WARN` e `JDA-DONE` no stdout. Saída 137 ou `OutOfMemoryError` é tratada como falta de memória.

Se o Docker não estiver disponível, **Aprofundar** responde com o motivo para HPROF e para PHD sem jdmpview local. O estado também aparece em **Configurações → Saúde do ambiente**. A triagem de texto funciona sem Docker.

Para PHD, o usuário também pode configurar em **Configurações → Motor de heap** o caminho absoluto de um `jdmpview` confiável já instalado. Com esse caminho, PHD roda localmente, fora do contêiner, sem isolamento de rede ou limite de recursos do Docker; limpe o campo para voltar ao Docker. HPROF continua usando o MAT em Docker. Os resultados ficam na pasta privada do caso.

## Consultas OQL

OQL (Object Query Language) é a linguagem de consulta do Eclipse MAT: `SELECT colunas FROM classe alias WHERE condição`. No canvas, ela roda na mesma fila do motor, sobre os índices que a análise profunda deixou, sem reindexar; abrir os índices leva por volta de 20 s e uma varredura de milhões de objetos leva alguns minutos. Exige um HPROF já aprofundado.

Na vista **Memória → Consulta OQL**, escolha um exemplo ou escreva a consulta, clique **Executar consulta** e acompanhe o estado na lista **Consultas deste caso**. A mesma consulta reaproveita o resultado guardado, a menos que você marque reexecutar.

Exemplo usado na validação em um JBoss com muitas threads `Timer-N`: quem referencia cada `java.util.Timer`?

```sql
SELECT classof(r).@name AS referenciador, toHex(r.@objectAddress) AS endereco
  FROM OBJECTS ( SELECT OBJECTS inbounds(t) FROM java.util.Timer t ) r
```

No heap de 1,7 GB, respondeu em 22 s com 217 linhas: metade delas `com.ibm.db2.jcc.t4.T4XAConnection`, ou seja, um timer por conexão XA do driver DB2. Para ver os class loaders dessas threads:

```sql
SELECT toHex(t.@objectAddress) AS endereco, t.@retainedHeapSize AS retido,
       t.contextClassLoader.@displayName AS classloader
  FROM java.util.TimerThread t
```

Regras do modo em lote do MAT, checadas pelo canvas:
- só `SELECT`, uma consulta por vez, até 4000 caracteres;
- literais entre aspas **duplas** (aspas simples não casam);
- `COUNT`, `SUM` e outras agregações não geram tabela: liste as linhas e leia o total;
- `SELECT *` devolve só a lista de objetos: projete colunas (`toHex(x.@objectAddress)`, `x.@retainedHeapSize`, `x.@length`, `classof(x).@name`, campos pelo nome, como `m.size`);
- até 5000 linhas guardadas; células mascaradas e cortadas em 2000 caracteres.

Pelo agente: `run_oql` `{caseId, query}` e depois `get_oql` `{caseId, jobId}`; no standalone, `POST /api/cases/<id>/oql` e `GET /api/cases/<id>/oql?job=<jobId>`. O cliente da skill envia `X-JDA-Agent: 1`, e o servidor aplica a projeção do agente (sem textos).

## Modo standalone

Sem o Copilot, com Node.js 22+:

```powershell
./jda.ps1          # Windows
```
```sh
./jda.sh           # Linux / macOS
```

Abra a URL impressa. `JDA_PORT` fixa a porta. Os dados são os mesmos do canvas.

### Em contêiner (sem precisar de Node.js)

Numa máquina que só tem Docker, rode o canvas num contêiner e compartilhe as pastas onde ficam os dumps:

```powershell
./jda-docker.ps1 C:\dumps D:\incidentes    # Windows
```
```sh
./jda-docker.sh ~/dumps /var/incidentes      # Linux / macOS
```

Sem pastas, a pasta `examples` do repositório é compartilhada. As pastas são compartilhadas só para leitura, os casos ficam na mesma pasta de dados do modo nativo e a porta é 47123 (`-Port` / `JDA_PORT` para mudar). A análise profunda de heap dumps também funciona: o script dá ao canvas acesso ao Docker do seu computador (o socket), e o canvas inicia o Eclipse MAT em outro contêiner, como no modo nativo. Na primeira vez é construída uma pequena imagem do canvas (Node.js e o cliente do Docker, a partir de `container/Dockerfile`); sem internet, usa `node:22-alpine`, sem a análise profunda.

## Seus arquivos: nativo ou contêiner

O canvas pode rodar no seu computador (Copilot ou `./jda.ps1`) ou num contêiner (`./jda-docker.ps1`, ou quando o agente o inicia assim). A interface é a mesma e sempre usa **os caminhos do seu computador**:

- O indicador no topo e **Configurações → Onde o canvas está rodando** dizem qual modo está ativo. No contêiner, listam as pastas do seu computador que ele enxerga, cada uma com um botão **Permitir esta pasta**.
- As **pastas permitidas** são guardadas como caminhos do seu computador, então as mesmas configurações valem nos dois modos. Uma pasta que não está disponível onde o canvas roda fica marcada como *não encontrada* e não atrapalha as outras.
- Quando um caminho está errado, a mensagem diz por quê: um arquivo que não existe mostra o que há na pasta mais próxima; uma pasta não compartilhada com o contêiner diz quais pastas estão compartilhadas.

Quem inicia o canvas num contêiner declara as pastas compartilhadas em `JDA_PATH_MAP` (`<caminho no seu computador>=<caminho no contêiner>`, separados por `;`); `jda-docker.ps1` / `jda-docker.sh` fazem isso por você. Um agente que inicia o canvas em contêiner deve usar esses scripts, ou passar as mesmas variáveis (`JDA_PATH_MAP`, `JDA_RUNTIME=container`, `JDA_BIND_HOST=0.0.0.0`, `JDA_PUBLIC_HOST=127.0.0.1`, `JDA_PORT`; para a análise profunda, também o socket do Docker e `JDA_DATA_HOST`, o caminho da pasta de dados no seu computador).

O canvas nativo e o de contêiner podem rodar ao mesmo tempo na mesma pasta de dados: cada um só pega as análises de heap que consegue executar, e os caminhos anexados de uma pasta são guardados como caminhos do seu computador, então um caso funciona nos dois modos.

## Limitações

- **System dump do OpenJ9:** não validado; o `core_pattern` do Docker Desktop impediu gerar a fixture.
- **PHD:** só rankings de classes; não tem referências, logo não há retido nem elos com threads.
- **Perfis de plataforma:** inferidos por nomes de thread e validados só com dumps sintéticos; confirme ou troque o perfil no caso.
- **Validações humanas pendentes:** teste cego (V7), dumps reais de plataforma (V10) e casos resolvidos (V12). Roteiro em `test/blind-test.md`.

## Testes

```sh
docker run --rm -v "<extension-dir>:/w:ro" -w /w node:22-alpine sh -c 'node --test test/*.test.mjs'
```
