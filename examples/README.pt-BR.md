# Exemplos

[English](README.md) · **Português**

Um conjunto de casos prontos para se familiarizar com o JVM Dump Analyzer. Cada pasta reproduz um dos problemas listados em [O que a ferramenta identifica](../README.pt-BR.md#o-que-a-ferramenta-identifica): traz os artefatos que você coletaria em produção (thread dumps, javacores, histogramas, GC logs, NMT, um heap dump) e um README que mostra, passo a passo, como encontrar o problema com a ferramenta.

A aplicação é fictícia: suas classes ficam no pacote `com.exemple` (pedidos, estoque, preços, sessões…). Os artefatos, porém, são **reais**: foram gerados por JVMs reais (HotSpot 21 / Eclipse Temurin e OpenJ9 21 / IBM Semeru) executando esse código, e coletados com as ferramentas da própria JVM (`jstack -l`, `jcmd`, `kill -3`). Os nomes das threads imitam cada servidor de aplicação (Tomcat no Spring Boot, Undertow no JBoss EAP, WebContainer no WebSphere), então a ferramenta escolhe o perfil de plataforma correspondente.

Quando o mesmo problema aparece de forma diferente em stacks diferentes, há uma pasta por stack, com a stack entre parênteses.

## Como usar um caso

1. Abra o canvas (ou rode em modo standalone com `./jda.ps1` / `./jda.sh`) e clique em **＋ Novo caso**. Dar ao caso o nome da pasta ajuda.
2. Em **Artefatos**, arraste os arquivos da pasta (**Enviar arquivos**) ou use **Usar de uma pasta do seu computador**: permita a pasta `examples` uma vez, entre na pasta do caso, marque os arquivos (os READMEs são reconhecidos como não artefatos) e clique em **Anexar**. Com `./jda-docker.ps1` (sem argumentos), a pasta `examples` já vem compartilhada e é oferecida com um clique.
3. Siga o README do caso: ele diz onde olhar e o que você deve ver.

Dois casos precisam de um passo a mais:
- **12 · Pool de threads saturado**: a regra precisa da capacidade do pool, que o dump não informa. Peça ao agente para configurar o caso (`poolCapacity`), como explica o README.
- **14 · Grande retentor**: o heap dump precisa de **Aprofundar**, que usa Docker (Eclipse MAT num contêiner).

## Casos

Os números correspondem aos achados listados no README principal; todo caso tem um achado automático (o 21 pelo achado 17, na categoria *Class*).

| # | Caso | O que mostra | Artefatos | Encontrado por |
|---|---|---|---|---|
| 01 | [Deadlock (Spring Boot)](<01-deadlock (Spring Boot)/README.pt-BR.md>) | Duas threads de requisição pegam dois monitores em ordem inversa | 3 jstack | regra `deadlock` |
| 01 | [Deadlock (JBoss EAP)](<01-deadlock (JBoss EAP)/README.pt-BR.md>) | O mesmo deadlock com `ReentrantLock` (exige `-l`) | 3 jstack | regra `deadlock` |
| 01 | [Deadlock (WebSphere OpenJ9)](<01-deadlock (WebSphere OpenJ9)/README.pt-BR.md>) | O mesmo deadlock em javacores do OpenJ9 | 3 javacores | regra `deadlock` |
| 02 | [Ciclo de espera inferido](<02-inferred-wait-cycle/README.pt-BR.md>) | Deadlock em dumps cujo relatório de deadlock foi cortado | 3 jstack | regra `ciclo` |
| 03 | [Contenção de lock (Spring Boot)](<03-lock-contention (Spring Boot)/README.pt-BR.md>) | Requisições em fila atrás de um cache atualizado segurando o lock | 3 jstack | regra `contencao` |
| 03 | [Contenção de lock (JBoss EAP)](<03-lock-contention (JBoss EAP)/README.pt-BR.md>) | A mesma contenção no pool compartilhado do EAP | 3 jstack | regra `contencao` |
| 04 | [Log serializando as requisições](<04-logging-serializing-requests/README.pt-BR.md>) | Um handler de log síncrono num disco lento | 3 jstack | regra `lock-de-log` |
| 05 | [Espera sem detentora conhecida](<05-wait-without-known-holder/README.pt-BR.md>) | Threads estacionadas num `ReentrantLock` em dumps sem `-l` | 3 jstack | regra `sem-detentora` |
| 06 | [Espera na inicialização de classe (HotSpot)](<06-class-initialization-wait (HotSpot)/README.pt-BR.md>) | I/O dentro de um inicializador estático | 3 jstack | regra `class-init` |
| 06 | [Espera na inicialização de classe (WebSphere OpenJ9)](<06-class-initialization-wait (WebSphere OpenJ9)/README.pt-BR.md>) | O mesmo, em javacores do OpenJ9 | 3 javacores | regra `class-init` |
| 07 | [Stack repetida](<07-repeated-stack/README.pt-BR.md>) | Uma requisição consultando um gateway que nunca responde | 3 jstack | regra `stack-repetida` |
| 08 | [Thread com CPU alta](<08-high-cpu-thread/README.pt-BR.md>) | Um cálculo de desconto exponencial | 3 jstack | regra `cpu` |
| 09 | [Event loop bloqueado (Spring Boot WebFlux)](<09-blocked-event-loop (Spring Boot WebFlux)/README.pt-BR.md>) | DAO bloqueante chamado num event loop do Reactor Netty | 3 jstack | regra `event-loop-bloqueado` |
| 09 | [Event loop bloqueado (JBoss EAP)](<09-blocked-event-loop (JBoss EAP)/README.pt-BR.md>) | Trabalho bloqueante numa thread de I/O XNIO do Undertow | 3 jstack | regra `event-loop-bloqueado` |
| 10 | [Finalizer ocupado](<10-busy-finalizer/README.pt-BR.md>) | Um `finalize()` lento bloqueando a thread Finalizer | 3 jstack | regra `finalizer` |
| 11 | [Agendador do Spring com uma thread só](<11-single-spring-scheduler-thread/README.pt-BR.md>) | Um job `@Scheduled` longo segurando a `scheduling-1` | 3 jstack | regra `scheduling-unico` |
| 12 | [Pool de threads saturado (Spring Boot)](<12-saturated-thread-pool (Spring Boot)/README.pt-BR.md>) | Todos os workers do Tomcat presos numa chamada externa sem timeout | 3 jstack | regra `pool-saturado` |
| 12 | [Pool de threads saturado (JBoss EAP)](<12-saturated-thread-pool (JBoss EAP)/README.pt-BR.md>) | O mesmo no pool `default task` do EAP | 3 jstack | regra `pool-saturado` |
| 12 | [Pool de threads saturado (WebSphere OpenJ9)](<12-saturated-thread-pool (WebSphere OpenJ9)/README.pt-BR.md>) | O mesmo no pool WebContainer | 3 javacores | regra `pool-saturado` |
| 13 | [Classe crescendo entre histogramas](<13-class-growing-between-histograms/README.pt-BR.md>) | Sessões de usuário que nunca são removidas | 3 histogramas | regra `crescimento` |
| 14 | [Grande retentor](<14-large-retainer/README.pt-BR.md>) | Uma thread e um mapa estático segurando a maior parte do heap | heap dump | regra `retido` (MAT) |
| 15 | [Piso após Full GC subindo](<15-floor-after-full-gc-rising/README.pt-BR.md>) | O vazamento de sessões visto no GC log | GC log | regra `gc-piso` |
| 16 | [Maior área de memória nativa](<16-largest-native-memory-area/README.pt-BR.md>) | Buffers diretos fora do heap | 1 NMT | regra `nmt` |
| 17 | [Memória nativa crescendo](<17-native-memory-growing/README.pt-BR.md>) | O processo cresce, o heap não | 2 NMT | regra `nmt-cresce` |
| 18 | [Heap perto do limite](<18-heap-close-to-the-limit/README.pt-BR.md>) | Conjunto vivo perto do `-Xmx` | GC log + NMT | regra `heap-perto-limite` |
| 19 | [Sobrecarga de GC](<19-gc-overhead/README.pt-BR.md>) | Cerca de um terço do tempo em pausas de GC | GC log | regra `gc-sobrecarga` |
| 20 | [Vazamento de threads](<20-thread-leak/README.pt-BR.md>) | Uma thread nova por notificação | 2 jstack + 2 NMT | regras `threads-crescem` e `nmt-cresce` |
| 21 | [Vazamento de class loader](<21-classloader-leak/README.pt-BR.md>) | Class loaders antigos de plugins nunca liberados | 2 NMT | regra `nmt-cresce` (Class) |
| 22 | [-Xmx maior que o limite do contêiner (WebSphere OpenJ9)](<22-heap-larger-than-container-limit (WebSphere OpenJ9)/README.pt-BR.md>) | Heap de 512 MiB num contêiner de 256 MiB | javacore | regra `xmx-limite` |

Outros itens do README principal são cobertos por esses casos: *quem retém memória e em qual código* (14), *o processo cresce mas o heap não* (17), *onde as threads se concentram* (03, 04, 12) e *gargalos por papel de thread* (09, 11, 12).

Além do achado de que cada caso trata, você também verá achados secundários verdadeiros para os mesmos dados (por exemplo, "stack repetida" para threads presas num deadlock). É esperado: as regras observam; a conclusão é sua. Os casos OpenJ9 (01, 06, 12) também mostram `xmx-limite`: foram coletados com `-Xmx256m` num contêiner de 256 MiB, o que é verdade.

## Como os artefatos foram gerados

Tudo o que é preciso para gerá-los de novo está em [`_source/`](_source):

- `src/com/exemple/…` — a aplicação fictícia, uma classe por problema (`OrderService`, `PriceCache`, `AuditLog`, `FeatureFlags`, `SessionRegistry`, `BlobBuffers`…), e `com.exemple.demo.ScenarioMain`, o lançador que monta cada cenário. Os frames dele (`ScenarioMain.lambda$main$…`) aparecem no fundo de algumas stacks.
- `generate.sh` — inicia cada cenário num contêiner, espera o problema se estabelecer e coleta os artefatos com as ferramentas da JVM.
- `validate.mjs` — carrega todos os casos numa pasta de dados descartável e imprime os achados, para conferir que cada caso continua mostrando seu problema.

```sh
# a partir da raiz do repositório
docker run --rm -v "$PWD/examples:/out" -w /out eclipse-temurin:21-jdk bash _source/generate.sh hotspot
docker run --rm --memory=256m -v "$PWD/examples:/out" -w /out ibm-semeru-runtimes:open-21-jdk bash _source/generate.sh openj9
docker run --rm -v "$PWD:/w:ro" -w /w node:22-alpine node examples/_source/validate.mjs
```

Passe o nome de uma pasta como segundo argumento do `generate.sh` (ou primeiro do `validate.mjs`) para trabalhar num único caso. Só o caso 02 foi editado depois da coleta: os dumps foram cortados logo antes do relatório de deadlock, de propósito, para reproduzir um dump copiado de um log cujo final se perdeu.
