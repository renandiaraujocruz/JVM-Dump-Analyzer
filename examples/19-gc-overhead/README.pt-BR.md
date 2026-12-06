# 19 · Sobrecarga de GC

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

Com a maior parte de um heap pequeno viva, o G1 precisa coletar o tempo todo para abrir espaço para novas alocações. A aplicação passa uma fatia grande do tempo em pausas de GC em vez de atender requisições.

## Artefatos

gc.log — HotSpot 21 (G1), `-Xmx48m`, ~36 MiB vivos, ~12 s.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Heap vs. nativo → Números-chave**: *Sobrecarga de GC* fica em torno de 35% — mais de um terço do período do log em pausas.
3. Seção **GC log**: número de pausas, tempo total em pausa e maior pausa.
4. No gráfico, as pausas ficam coladas umas nas outras e o heap depois do GC continua alto.

## O que a ferramenta mostra

- **Sobrecarga de GC** (regra `gc-sobrecarga`): as pausas somam cerca de 35% do período do log.
- **Heap perto do seu tamanho** (regra `heap-perto-limite`) também: o piso é ~79% do heap, por isso os GCs são tão frequentes.

## Como corrigir

Dê espaço ao conjunto vivo (heap maior) ou reduza-o. Acima de ~98% de sobrecarga a JVM lança `OutOfMemoryError: GC overhead limit exceeded` (Parallel GC).

[← Todos os exemplos](../README.pt-BR.md)
