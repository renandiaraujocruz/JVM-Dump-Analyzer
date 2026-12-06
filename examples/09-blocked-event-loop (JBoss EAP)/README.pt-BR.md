# 09 · Event loop bloqueado (JBoss EAP)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

No EAP/WildFly, as threads de I/O XNIO do Undertow (`default I/O-N`) são event loops: devem passar o trabalho bloqueante para os workers `default task`. Aqui um handler executa o DAO bloqueante em `default I/O-3`.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21. Threads de I/O com nomes do Undertow/XNIO no EAP (`default I/O-N`).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → Perfil de plataforma**: JBoss EAP / WildFly; as threads `default I/O-*` recebem o papel *event-loop* ("XNIO I/O thread: não pode bloquear").
3. **Visão geral → O que não sabemos**: a hipótese de event loop bloqueado para `default I/O-3`.

## O que a ferramenta mostra

- Hipótese: event loop bloqueado `default I/O-3`.

## Como corrigir

Num `HttpHandler` do Undertow, chame `exchange.dispatch(...)` antes do trabalho bloqueante (ou use um servlet, que já roda no pool de workers).

[← Todos os exemplos](../README.pt-BR.md)
