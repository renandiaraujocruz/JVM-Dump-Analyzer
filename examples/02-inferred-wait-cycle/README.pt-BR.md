# 02 · Ciclo de espera inferido

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

HotSpot e OpenJ9 detectam deadlocks sozinhos e os escrevem no fim do dump. Quando essa seção falta, a ferramenta ainda monta o grafo de espera a partir das linhas `waiting to lock` / `locked` e encontra o ciclo por conta própria, mas o marca como **hipótese**.

## Artefatos

jstack-1.txt … jstack-3.txt — dumps reais do HotSpot 21 do deadlock Spring Boot, **cortados logo antes da seção "Found one Java-level deadlock"**, como acontece quando um dump é copiado de um log de console e o final se perde.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que não sabemos**: "Hipótese a verificar: Ciclo de espera inferido…".
3. **Locks → Ciclos de espera**: o selo diz *ciclo inferido* em vez de *deadlock declarado pela JVM*.
4. Compare com **01-deadlock (Spring Boot)**: mesmas threads, mesmos locks, confiança diferente.

## O que a ferramenta mostra

- Hipótese: ciclo de espera inferido entre `http-nio-8080-exec-1` e `-2`.
- Os mesmos achados de contenção do caso declarado.

## Como corrigir

Confirme com um dump completo (`jcmd <pid> Thread.print -l`, que sempre termina com o relatório de deadlock). Depois corrija a ordem dos locks.

[← Todos os exemplos](../README.pt-BR.md)
