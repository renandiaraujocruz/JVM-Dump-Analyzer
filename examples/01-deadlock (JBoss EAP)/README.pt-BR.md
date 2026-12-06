# 01 · Deadlock (JBoss EAP)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

O mesmo deadlock por ordem de locks do caso Spring Boot, mas com `java.util.concurrent.locks.ReentrantLock` em vez de `synchronized`. As threads ficam WAITING (estacionadas), não BLOCKED, e as donas só aparecem porque o dump foi coletado com `-l`.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`. Threads com nomes do worker do EAP/WildFly (`default task-N`).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → Perfil de plataforma**: a sugestão é JBoss EAP / WildFly.
3. **Locks**: o ciclo é entre `default task-1` e `default task-2`; as setas são roxas (*estacionada em*) e verdes tracejadas (*detém o sincronizador*).
4. Abra uma thread: **Sincronizadores detidos** lista o `ReentrantLock$NonfairSync` que ela possui; **Espera por** mostra aquele em que ela está estacionada.

## O que a ferramenta mostra

- Deadlock declarado pela JVM entre `default task-1` e `default task-2`.
- Dois achados de contenção em `ReentrantLock$NonfairSync`, cada um detido por uma das duas threads.

## Como corrigir

Igual aos monitores: uma única ordem de locks, ou `tryLock(timeout)` e recuar.

> **Observação:** Compare com **05-wait-without-known-holder**: sem `-l`, as donas dos locks j.u.c não são listadas e a ferramenta não consegue fechar o ciclo.

[← Todos os exemplos](../README.pt-BR.md)
