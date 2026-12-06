# 06 · Espera na inicialização de classe (WebSphere / OpenJ9)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

O mesmo inicializador estático de `FeatureFlags`, no OpenJ9. Aqui as threads que esperam ficam WAITING (`CW`) num lock interno de inicialização de classe, listado na seção LOCKS do javacore.

## Artefatos

javacore-1.txt … javacore-3.txt — IBM Semeru (OpenJ9) 21, `kill -3`.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: o achado de inicialização de classe, com a thread dentro do `<clinit>`.
3. **Threads**: as que esperam estão `WAITING (CW)`; compare com as RUNNABLE do caso HotSpot.

## O que a ferramenta mostra

- Espera na inicialização de classe: 4 threads `WebContainer`, uma delas dentro do `<clinit>`.

## Como corrigir

Igual ao HotSpot.

[← Todos os exemplos](../README.pt-BR.md)
