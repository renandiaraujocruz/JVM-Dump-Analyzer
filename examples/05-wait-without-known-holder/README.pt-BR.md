# 05 · Espera sem detentora conhecida

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`PaymentLedger` é protegido por um `ReentrantLock`. Uma thread o segura durante uma liquidação lenta e outras cinco ficam estacionadas esperando. Como os dumps foram coletados sem `-l`, o HotSpot não imprime *Locked ownable synchronizers*, e ninguém aparece como dona.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, **`jstack` sem `-l`** (de propósito).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → Cobertura da análise**: o aviso *dump sem -l (sem sincronizadores)*.
3. **Locks**: o `ReentrantLock$NonfairSync` tem a situação *informação insuficiente*: cinco threads estacionadas, nenhuma detentora.
4. **Threads**: `http-nio-8080-exec-1` está dormindo dentro de `PaymentLedger.settleBatch` — é a dona real, mas o dump não consegue provar.

## O que a ferramenta mostra

- 5 threads esperando `ReentrantLock$NonfairSync`, mas nenhuma thread aparece detendo esse lock.

## Como corrigir

Colete com `jstack -l <pid>` ou `jcmd <pid> Thread.print -l` (é o que diz o próximo passo do achado). Com `-l`, o caso vira uma contenção de lock comum.

[← Todos os exemplos](../README.pt-BR.md)
