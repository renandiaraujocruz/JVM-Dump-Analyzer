# Teste cego (V7) — roteiro

Objetivo: verificar se uma pessoa, **usando só o canvas**, chega ao mesmo entendimento que o agente.
Execução humana; registre o resultado no fim deste arquivo ou no caso do spec-council.

## Papéis
- **Preparador**: monta os casos plantados e o gabarito; não participa da análise.
- **Analista**: colega que não viu os dumps nem o gabarito. Usa apenas o canvas (sem agente, sem terminal).
- **Agente**: em sessão separada, analisa o mesmo caso só pelas ações do canvas e registra achados.

## Casos plantados (gerar com `eclipse-temurin:21-jdk` e `ibm-semeru-runtimes:open-21-jdk`)
| # | Cenário | Artefatos | Gabarito (o que deve ser encontrado) | Armadilha |
|---|---------|-----------|--------------------------------------|-----------|
| 1 | Deadlock entre dois workers | 3 jstack com 5 s de intervalo | Deadlock declarado pela JVM; as duas threads, os dois monitores e os frames de aquisição | Achar que outras BLOCKED fazem parte do ciclo |
| 2 | Lock disputado (log síncrono) | 3 jstack | Uma detentora em I/O de arquivo segurando o monitor; N threads em fila; mesma fila nas 3 amostras | Chamar a detentora de culpada sem olhar o que ela faz |
| 3 | CPU alta em um laço | 3 jstack | Maior ΔCPU ms numa thread com a mesma stack nas 3 amostras | Confundir RUNNABLE em socket com CPU |
| 4 | Event loop bloqueado (Spring WebFlux) | 3 jstack | `reactor-http-nio-*` em `Thread.sleep`/JDBC; regra «event loop bloqueado» | Event loop ocioso em epoll não é problema |
| 5 | Vazamento em cache estático | 2 histogramas + 1 heap dump | Crescimento de uma classe; dominador mantido por campo estático (**não atribuível** a thread) | Atribuir a memória a uma thread que só referencia |
| 6 | Objeto grande em local de uma thread | 1 heap dump | Elo «retido por esta thread» demonstrado pela dominância | Duas threads referenciando o mesmo objeto: dois elos, sem «retido» |
| 7 | OpenJ9 travado | 3 javacore | Estados originais (`B`, `CW`), monitor disputado, `1TISIGINFO` | ENVINFO nunca aparece para o agente |
| 8 | Controle negativo | 3 jstack de sistema ocioso | Nenhum achado de regra; visão geral diz o que os dados **não** dizem | Inventar problema |

Plante em cópias: CPF em nome de thread, `token=…` no gatilho do javacore e `-Ddb.password=…` no ENVINFO (V8).

## Procedimento
1. Preparador cria um caso por cenário e anexa os artefatos (sem título revelador: «Caso A», «Caso B»…).
2. Analista, por caso: registra em até 15 minutos **afirmação, evidência (vista + seleção), o que refutaria e próximo passo**,
   usando só tooltips, vistas e filtros. Anota onde ficou em dúvida e qual tooltip consultou.
3. Agente, em sessão separada, faz o mesmo pelas ações (`get_overview`, `query`, `get_thread`, `add_finding`).
4. Preparador compara os dois com o gabarito.

## Critérios
- **Concordância**: analista e agente chegam à mesma afirmação principal e às mesmas evidências em ≥ 7 de 8 casos.
- **Armadilhas**: nenhuma afirmação de posse/culpa sem elo demonstrado; caso 8 sem falso positivo.
- **Tooltips**: cada dúvida anotada deve ter sido resolvida por um tooltip; dúvida não resolvida = lacuna de ajuda (abrir item).
- **Privacidade**: nenhum canário aparece em respostas do agente nem no pacote exportado.

## Registro
| Data | Analista | Casos concordantes | Armadilhas caídas | Lacunas de tooltip | Observações |
|------|----------|--------------------|-------------------|--------------------|-------------|
|      |          |                    |                   |                    |             |
