# 10 · Thread Finalizer ocupada

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`LegacyFileHandle` fecha arquivos no `finalize()`, e o fechamento vai para um compartilhamento de rede lento. A JVM tem uma única thread `Finalizer`; enquanto ela fica presa num `finalize()`, todo outro objeto à espera de finalização continua na memória.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que não sabemos**: "A thread Finalizer está ocupada em com.exemple.legacy.LegacyFileHandle.finalize…".
3. **Threads**, marque *mostrar internas da JVM*: `Finalizer` está TIMED_WAITING dentro de código da aplicação em vez de ociosa em `ReferenceQueue.remove`.

## O que a ferramenta mostra

- Hipótese: Finalizer ocupado em `LegacyFileHandle.finalize`.

## Como corrigir

Troque `finalize()` por `try-with-resources` (`AutoCloseable`) ou `java.lang.ref.Cleaner`. A finalização está marcada para remoção; `--finalization=disabled` mostra o que quebra.

[← Todos os exemplos](../README.pt-BR.md)
