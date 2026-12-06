# 17 · Memória nativa crescendo (o processo cresce, o heap não)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

Entre as duas coletas, `BlobBuffers` aloca mais 96 MiB de buffers diretos. O heap Java não muda nada; só a categoria nativa *Other* cresce. É o caso clássico "o contêiner é morto por falta de memória, mas o heap está bem".

## Artefatos

nmt-1.txt, nmt-2.txt — dois resumos NMT com alguns segundos de intervalo. **Anexe nmt-1 antes de nmt-2**: o NMT não tem horário, então a ferramenta ordena as coletas pela data do arquivo e depois pela ordem de anexação.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: "Entre nmt-1.txt e nmt-2.txt, a categoria nativa Other passou de 16 MiB para 112 MiB (+96 MiB)".
3. **Heap vs. nativo → Variação entre coletas NMT**: *Other* fica em destaque; *Java Heap* não muda.

## O que a ferramenta mostra

- Memória nativa crescendo: *Other* +96 MiB (regra `nmt-cresce`).
- Maior área nativa: *Other*.

## Como corrigir

Igual ao caso 16. Duas coletas mostram variação, não tendência: colete uma terceira depois para confirmar que continua crescendo.

[← Todos os exemplos](../README.pt-BR.md)
