# 16 · Maior área de memória nativa

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`BlobBuffers` mantém 112 MiB de `ByteBuffer`s diretos para uploads. Buffers diretos vivem **fora** do heap Java, então o heap parece bem enquanto o RSS do processo é muito maior que o `-Xmx`. O NMT os conta na categoria *Other*.

## Artefatos

nmt-summary.txt — `jcmd <pid> VM.native_memory summary`, HotSpot 21 iniciado com `-XX:NativeMemoryTracking=summary`.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: "Maior área nativa comprometida (NMT, fora do heap Java): Other com 112 MiB…".
3. **Heap vs. nativo → Composição (NMT)**: *Java Heap* tem 256 MiB, mas *Other* é a maior fatia nativa.
4. **Leituras cruzadas**: o nativo fora do heap comparado com o total rastreado.

## O que a ferramenta mostra

- Maior área nativa: *Other* com 112 MiB (regra `nmt`).

## Como corrigir

Limite a memória direta com `-XX:MaxDirectMemorySize`, libere os buffers depois do uso (ou use um pool) e dimensione o contêiner para heap + nativo.

[← Todos os exemplos](../README.pt-BR.md)
