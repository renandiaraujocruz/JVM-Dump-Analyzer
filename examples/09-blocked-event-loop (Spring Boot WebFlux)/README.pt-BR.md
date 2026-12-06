# 09 · Event loop bloqueado (Spring Boot WebFlux)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

Um handler reativo (`ProductHandler.getProduct`) chama um DAO bloqueante (`LegacyInventoryDao.findStock`) direto no event loop. Um event loop atende muitas conexões; enquanto `reactor-http-nio-3` está bloqueada, toda requisição atribuída a ela espera.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21. Threads de event loop com nomes do Reactor Netty (`reactor-http-nio-N`).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → Perfil de plataforma**: Spring Boot (sugestão automática). As threads `reactor-http-nio-*` recebem o papel *event-loop*.
3. **Visão geral → O que não sabemos**: "Thread de event loop reactor-http-nio-3 está TIMED_WAITING fora do seletor…".
4. **Threads**, filtro *Papel = event-loop*: três estão ociosas, uma está dentro de `ProductHandler`.

## O que a ferramenta mostra

- Hipótese: event loop bloqueado `reactor-http-nio-3` (uma por amostra).

## Como corrigir

Tire a chamada bloqueante do event loop: `Mono.fromCallable(...).subscribeOn(Schedulers.boundedElastic())`, ou use um driver reativo (R2DBC, WebClient).

[← Todos os exemplos](../README.pt-BR.md)
