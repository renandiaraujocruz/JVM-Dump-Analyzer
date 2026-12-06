# 01 · Deadlock (WebSphere / OpenJ9)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

O mesmo deadlock com `synchronized` do caso Spring Boot, capturado como javacores do OpenJ9. O formato é outro (seções `1LKDEADLOCK`, `3XMTHREADINFO`, estados `B`/`CW`/`P`), mas a ferramenta o lê para as mesmas vistas.

## Artefatos

javacore-1.txt … javacore-3.txt — IBM Semeru (OpenJ9) 21, `kill -3`, com 5 s de intervalo. Threads com nomes do pool do WebSphere tradicional (`WebContainer : N`).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → Amostras de threads**: a coluna JVM diz OpenJ9; a sugestão de perfil é WebSphere.
3. **Threads**: a coluna *Estado* mostra o código do javacore entre parênteses (ex.: `BLOCKED (B)`).
4. **Locks**: o mesmo ciclo e o mesmo acúmulo do caso HotSpot.

## O que a ferramenta mostra

- Deadlock declarado pela JVM entre duas threads `WebContainer`.
- Contenção de lock atrás do monitor do pedido.

## Como corrigir

Uma única ordem de locks. No WebSphere, confira também as mensagens de thread travada (`WSVR0605W`) no `SystemOut.log`: elas apontam para as mesmas threads.

[← Todos os exemplos](../README.pt-BR.md)
