# 03 · Contenção de lock (Spring Boot)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`PriceCache.priceOf` e `refreshFromRemote` são `synchronized`. Uma requisição atualiza o cache e, segurando o monitor, chama um serviço de preços lento (`PricingClient.fetchAllPrices`). Toda outra requisição que lê um preço espera atrás dela. Não há deadlock: a detentora não espera ninguém, só está lenta.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`, nomes de thread do Tomcat.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: "7 thread(s) esperam o monitor com.exemple.catalog.PriceCache, detido por http-nio-8080-exec-1 (TIMED_WAITING)".
3. **Locks**: um lock com sete setas vermelhas apontando para ele e uma verde até a detentora. A tabela mostra a situação *disputado*.
4. Clique na detentora. **Código envolvido** mostra o que ela faz enquanto segura o lock: `PricingClient.fetchAllPrices` ← `PriceCache.refreshFromRemote` (a linha `↳ detém o monitor com.exemple.catalog.PriceCache`).
5. **Matriz thread × amostra**: as mesmas linhas ficam vermelhas (BLOCKED) nas três amostras.

## O que a ferramenta mostra

- Contenção de lock: 7 threads esperando `com.exemple.catalog.PriceCache`, detido por `http-nio-8080-exec-1`, em 3 amostras.
- Stack repetida para a detentora e para as que esperam.

## Como corrigir

Não faça I/O segurando um lock: busque os preços fora do bloco `synchronized` e troque o mapa de forma atômica (ou use um cache com atualização assíncrona).

[← Todos os exemplos](../README.pt-BR.md)
