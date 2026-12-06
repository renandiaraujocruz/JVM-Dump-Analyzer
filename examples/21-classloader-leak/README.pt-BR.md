# 21 · Vazamento de class loader / metaspace

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`PluginLoader.reload` cria um class loader novo a cada recarga e mantém os antigos referenciados. Cada loader define sua própria classe proxy, então o número de classes carregadas e o metaspace crescem até `OutOfMemoryError: Metaspace`.

## Artefatos

nmt-1.txt, nmt-2.txt — HotSpot 21, antes e depois de 4 000 recargas de plugins. Anexe nmt-1 primeiro.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Heap vs. nativo → Variação entre coletas NMT**: a categoria *Class* cresce (+~17 MiB).
3. Tile **Classes**: o número de classes carregadas (NMT) está muito acima do que a aplicação precisa.
4. Duas coletas mostram a variação; uma terceira depois confirma a tendência.

## O que a ferramenta mostra

- Memória nativa crescendo: *Class* +~17 MiB (regra `nmt-cresce`).

## Como corrigir

Feche e descarte os class loaders antigos (e tudo o que referencia suas classes: threads, `ThreadLocal`s, drivers JDBC, caches). Comum em redeploys sem reinício.

[← Todos os exemplos](../README.pt-BR.md)
