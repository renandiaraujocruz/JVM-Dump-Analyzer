# 08 · Thread com CPU alta

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`DiscountEngine.bestCombination` testa todas as combinações de cupons de um carrinho — trabalho exponencial que ocupa um núcleo durante a requisição inteira.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21 (dumps do JDK 11+ trazem `cpu=` por thread).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: "http-nio-8080-exec-1 consumiu ~10 000 ms de CPU entre a primeira e a última amostra (intervalo de ~10 000 ms)" — praticamente um núcleo inteiro.
3. **Threads**, ordene por *CPU acumulada*: a thread fica no topo.
4. **Flame graph** (bottom-up): o bloco largo no topo é `DiscountEngine.scoreCombination`.

## O que a ferramenta mostra

- CPU: `http-nio-8080-exec-1` com ΔCPU ≈ intervalo.
- Stack repetida (RUNNABLE): CPU subindo + stack igual = laço quente.

## Como corrigir

Limite a busca (número de cupons, algoritmo guloso, cache de resultados). Um profiler (JFR, async-profiler) confirma onde o tempo vai.

[← Todos os exemplos](../README.pt-BR.md)
