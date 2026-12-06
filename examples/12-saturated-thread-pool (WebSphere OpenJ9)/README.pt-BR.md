# 12 · Pool de threads saturado (WebSphere / OpenJ9)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

O WebSphere tradicional atende requisições com threads `WebContainer : N` (tamanho máximo definido no console). O serviço da transportadora caiu e `ShippingQuoteClient` não tem timeout, então as 10 threads de requisição ficam presas em `readResponse` e novas requisições fazem fila. Nenhuma linha isolada do dump está "errada" — o problema é que **todos** os workers estão ocupados.

## Artefatos

javacore-1.txt … javacore-3.txt — IBM Semeru (OpenJ9) 21, pool WebContainer com 10 threads.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. Informe o tamanho do pool à ferramenta: no chat do Copilot, peça ao agente para *configurar o caso com poolCapacity {"WebContainer :": 10}* (ação `configure`). A regra só dispara com a capacidade conhecida, porque o dump não diz até quanto o pool pode crescer.
3. **Visão geral → O que sabemos**: "Pool … com 10 threads (capacidade informada: 10) e nenhuma ociosa".
4. **Threads**, agrupar por stack: um grupo com os 10 workers em `ShippingQuoteClient.readResponse` — a mesma chamada externa.

## O que a ferramenta mostra

- Pool saturado: `WebContainer :` com 10 threads e nenhuma ociosa (um por amostra).
- Stack repetida para todos os workers.

## Como corrigir

Ponha timeout (e circuit breaker) na chamada externa. Aumentar o pool só adia a saturação.

[← Todos os exemplos](../README.pt-BR.md)
