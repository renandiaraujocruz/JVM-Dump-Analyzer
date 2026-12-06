# 01 · Deadlock (Spring Boot)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`OrderService.placeOrder` pega o lock do pedido e depois o do estoque; `InventoryService.restock` pega na ordem inversa. Duas threads de requisição ficam esperando uma pela outra para sempre, e outras três requisições se acumulam atrás do lock do pedido.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`, com 5 s de intervalo. Threads com nomes do Tomcat embarcado (`http-nio-8080-exec-N`).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: o primeiro item é o deadlock declarado pela JVM, presente nas 3 amostras.
3. **Locks**: o quadro *Ciclos de espera* mostra `http-nio-8080-exec-1 → http-nio-8080-exec-2 → (volta ao início)`. No grafo, as duas threads têm borda vermelha.
4. Clique em cada thread do ciclo. Em **Código envolvido**, as linhas `↳ detém o monitor` mostram a ordem em que cada uma pegou os locks: `OrderService.placeOrder` → `InventoryService.reserveStock` vs. `InventoryService.restock` → `OrderService.cancelOrder`.
5. **Threads**, filtro *Locks = esperando lock*: os outros workers estão BLOCKED atrás do mesmo monitor, e o pool vai se esgotando.

## O que a ferramenta mostra

- Deadlock declarado pela JVM entre `http-nio-8080-exec-1` e `-2` (3 amostras).
- Contenção de lock: 4 threads esperando o monitor detido por `http-nio-8080-exec-1`.
- Stack repetida para os workers bloqueados.

## Como corrigir

Pegue os locks sempre na mesma ordem (ex.: estoque antes de pedido), ou troque os `synchronized` aninhados por um único lock ou por `tryLock` com timeout.

[← Todos os exemplos](../README.pt-BR.md)
