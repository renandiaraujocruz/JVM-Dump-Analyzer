# 12 · Pool de threads saturado (Spring Boot)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

O Tomcat embarcado atende requisições com threads `http-nio-8080-exec-N`. O serviço da transportadora caiu e `ShippingQuoteClient` não tem timeout, então as 10 threads de requisição ficam presas em `readResponse` e novas requisições fazem fila. Nenhuma linha isolada do dump está "errada" — o problema é que **todos** os workers estão ocupados.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, pool do Tomcat com 10 threads (`server.tomcat.threads.max=10`).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. Informe o tamanho do pool à ferramenta: no chat do Copilot, peça ao agente para *configurar o caso com poolCapacity {"http-nio-8080-exec": 10}* (ação `configure`). A regra só dispara com a capacidade conhecida, porque o dump não diz até quanto o pool pode crescer.
3. **Visão geral → O que sabemos**: "Pool … com 10 threads (capacidade informada: 10) e nenhuma ociosa".
4. **Threads**, agrupar por stack: um grupo com os 10 workers em `ShippingQuoteClient.readResponse` — a mesma chamada externa.

## O que a ferramenta mostra

- Pool saturado: `http-nio-8080-exec` com 10 threads e nenhuma ociosa (um por amostra).
- Stack repetida para todos os workers.

## Como corrigir

Ponha timeout (e circuit breaker) na chamada externa. Aumentar o pool só adia a saturação.

[← Todos os exemplos](../README.pt-BR.md)
