# JVM Dump Analyzer (canvas)

Canvas do Copilot para analisar artefatos de JVMs HotSpot e OpenJ9: thread dumps (jstack, jcmd, kill -3), javacores, histogramas de classes, GC log, NMT, JSON do `Thread.dump_to_file` e heap dumps (HPROF e PHD).
O usuário ou o agente anexam os arquivos; a análise roda localmente e os resultados ficam guardados por caso.
As vistas foram pensadas para que o usuário chegue, **só pelo canvas**, ao mesmo entendimento que o agente.

Funciona sozinho e não depende da skill `spec-council`. O pacote de evidências exportado pode ser entregue a ela.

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

Se `COPILOT_HOME` estiver definido, use `$COPILOT_HOME/extensions/jvm-dump-analyzer`. Não há dependências para instalar: o runtime do Copilot fornece o SDK. O Docker só é necessário para a análise profunda de heap dumps. Para atualizar, rode `git pull` na mesma pasta.

## Fluxo na interface

1. **Artefatos**: arraste os arquivos ou informe um caminho dentro de uma pasta permitida. Os formatos de texto são triados na hora; heap dumps têm o botão **Aprofundar** (Eclipse MAT).
2. **Visão geral**: o que sabemos, o que não sabemos, o que estes artefatos não dizem e o próximo passo. Mostra também amostras, cobertura e perfil de plataforma (JBoss EAP, WebSphere, Spring Boot ou genérico).
3. **Threads**: filtros, ordenação, busca dentro das stacks e agrupamento por stack. O detalhe da thread traz os frames, os locks, os elos e a mesma thread nas outras amostras.
4. **Locks**: grafo e tabela. Separa o deadlock declarado pela JVM do ciclo inferido.
5. **Memória**: classes (com Δ entre histogramas), dominadores e **da memória ao código** (objeto → frame → thread, com elo tipado).
6. **Achados**: todos seguem o mesmo contrato de evidência. Têm revisão, **Ver evidência** e exportação.

Vistas extras:
- **Matriz thread × amostra**
- **Flame graph** (top-down e bottom-up)
- **Heap vs. nativo**: números-chave por fonte (heap dump, histograma, thread dump, GC log, NMT, javacore), heap em uso × comprometido × limite, composição do NMT, leituras cruzadas, variação entre coletas NMT, pausas de GC e o que os artefatos do caso não medem, com os comandos de coleta. Coletas NMT são ordenadas pela data de modificação do arquivo. GC log: log unificado do JDK 9+ (`-Xlog:gc`, inclusive G1 com várias causas entre parênteses); NMT: `summary` e `summary.diff`.
- **Configurações** (pastas permitidas, Xmx do MAT, limite de upload, saúde do ambiente, casos e registro)

Todo campo tem um ⓘ. Passar o mouse mostra o resumo; clicar mostra o detalhe (o que é, como ler, valor esperado, armadilha, fonte e o que o dado **não** prova). Os textos ficam em `ui/help.pt-BR.json`.

Tabelas, grafo de locks, matriz, flame graph, gráfico de GC e blocos de texto têm o botão **⤢ Expandir**, que abre o painel em tela cheia. Para fechar, use **Fechar** ou Esc. O painel continua expandido depois de ordenar ou filtrar.

O tema segue o do VS Code (claro, escuro ou alto contraste), por isso não há botão de tema.

## Ações do agente

| Ação | O que faz |
|---|---|
| `create_case` | Cria um caso |
| `list_cases` | Lista os casos |
| `add_artifact` | Anexa um arquivo por caminho, somente dentro das pastas permitidas pelo usuário |
| `analyze` | `triagem` (imediata) ou `aprofundar` (MAT) |
| `get_status` | Estado dos artefatos e jobs do caso |
| `get_overview` | Visão geral do caso |
| `query` | Consultas: `threads`, `stacks`, `locks`, `classes`, `findings`, `links`, `dominators`, `objects`, `paths`, `native` (heap vs. memória nativa, mesmo conteúdo da vista) |
| `get_thread` | Detalhe de uma thread |
| `focus` | Leva o painel do usuário à evidência |
| `add_finding` | Registra um achado; exige `claim`, `status`, `links`, `evidence`, `searchedNotFound`, `falsifier`, `limits` e `nextStep` |
| `request_discard` | Cria **só a prévia** do descarte |
| `export_evidence` | Gera Markdown + JSON mascarado |
| `configure` | Título, descrição, perfil e capacidade de pools |

Pelas ações, o agente recebe apenas metadados por allowlist:
- **recebe:** classes, contagens, bytes, estados, frames de método e nomes de thread saneados e mascarados;
- **nunca recebe:** literais de String, propriedades de sistema, ENVINFO, caminhos de arquivo nem texto bruto dos dumps.

**Revelar** valores sem máscara só funciona no navegador. O resultado não é salvo e fica registrado no log do caso.

## Segurança e limites conhecidos

- **Servidor e credencial:** o servidor HTTP escuta só em `127.0.0.1`, em porta efêmera. A URL não carrega credencial: a página inicial define um cookie `HttpOnly; SameSite=Strict` com o token do processo. Toda chamada `/api` exige esse cookie, toda mutação exige `Origin` igual e cabeçalhos `Host` estranhos são recusados.
- **Ações destrutivas:** descartar e revelar exigem um nonce de uso único, obtido pela própria página.
- **Modelo de ameaça:** a proteção é contra páginas web e outros sites. Um processo local do mesmo usuário consegue ler os dados em disco e falar com o servidor. Este produto **não** promete que "nada sai da máquina": o que o agente recebe vai para o modelo que você usa no Copilot.
- **Descarte:** prévia, depois clique de confirmação na interface, depois execução no servidor. Só remove o que o produto criou; originais referenciados por caminho ficam.
- **Escrita em disco:** atômica, com marcador de formato e versão. Arquivo corrompido gera erro e nunca é sobrescrito.

## Motor de heap (Eclipse MAT via Docker)

A análise profunda de HPROF e PHD usa o MAT 1.17 dentro de um contêiner. O contêiner monta o dump só para leitura e trabalha na pasta privada do caso. Antes de começar, o preflight mede disco, memória do Docker e RAM; fora do orçamento, o job não inicia e a interface mostra os números.

A imagem é construída automaticamente na primeira análise profunda, a partir de `heap/docker/`. Base: `ibm-semeru-runtimes:open-21-jdk`. O build baixa o MAT 1.17.0 de `download.eclipse.org` e confere o sha256 fixado; só ele usa a rede. A tag é `jda-mat:1.17-<hash dos arquivos do contexto>`, de modo que editar um script gera uma imagem nova. Os jobs rodam com `--network none`. A imagem atende apenas amd64.

Conteúdo de `heap/docker/`:
- `run-mat.sh`: abre o HPROF uma vez com o relatório Spec `jda.xml` (histograma, dominadores, threads, suspeitos) e grava `report.zip` e `heap.threads`. Em seguida faz uma consulta OQL dos objetos locais de cada frame, reaproveitando os índices, e grava `locals.csv`. Os índices do MAT ficam em `/out/work`, dentro da pasta do caso.
- `run-phd.sh` + `phd.cmds`: `jdmpview` com `info class`, que gera `phd-info.txt`.
- Protocolo com a extensão: `JDA-PHASE`, `JDA-WARN` e `JDA-DONE` no stdout. Saída 137 ou `OutOfMemoryError` é tratada como falta de memória.

Se o Docker não estiver disponível, **Aprofundar** responde com o motivo, também visível em **Configurações → Saúde do ambiente**. A triagem de texto (thread dumps, javacores, histogramas, GC log, NMT, JSON) funciona sem Docker.

## Modo standalone

Sem o Copilot, com Node.js 22+:

```powershell
./jda.ps1          # Windows
```
```sh
./jda.sh           # Linux / macOS
```

Abra a URL impressa. `JDA_PORT` fixa a porta. Os dados são os mesmos do canvas.

## Limitações

- **System dump do OpenJ9:** não validado; o `core_pattern` do Docker Desktop impediu gerar a fixture.
- **PHD:** só rankings de classes; não tem referências, logo não há retido nem elos com threads.
- **Perfis de plataforma:** inferidos por nomes de thread e validados só com dumps sintéticos; confirme ou troque o perfil no caso.
- **Validações humanas pendentes:** teste cego (V7), dumps reais de plataforma (V10) e casos resolvidos (V12). Roteiro em `test/blind-test.md`.

## Testes

```sh
docker run --rm -v "<extension-dir>:/w:ro" -w /w node:22-alpine sh -c 'node --test test/*.test.mjs'
```
