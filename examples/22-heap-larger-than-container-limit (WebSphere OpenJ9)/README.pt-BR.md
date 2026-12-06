# 22 · -Xmx maior que o limite do contêiner (WebSphere / OpenJ9)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

A JVM pode crescer o heap até 512 MiB, mas o contêiner só tem 256 MiB. Bem antes de o heap encher, o kernel mata o processo (OOM killer) — sem `OutOfMemoryError` e sem heap dump.

## Artefatos

javacore.txt — IBM Semeru (OpenJ9) 21 rodando num contêiner com `--memory=256m` e `-Xmx512m`.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Heap vs. nativo → Memória no javacore**: heap total, em uso e livre. O heap ainda é pequeno (~17 MiB), mas nada o impede de crescer até 512 MiB.
3. A linha de comando do javacore (seção `1CICMDLINE`) mostra `-Xmx512m`.
4. **Limites do contêiner (cgroup)**: *Memory Limit* é 268 435 456 bytes (256 MiB), também em unidades legíveis.
5. Compare: só o limite do heap já é o dobro da memória do contêiner, antes de contar a memória nativa.

## O que a ferramenta mostra

- **`-Xmx` acima do limite do contêiner** (regra `xmx-limite`): o heap pode crescer até 512 MiB num contêiner de 256 MiB — 200% do limite, antes de contar a memória nativa.
- A seção cgroup do javacore mostra o limite de 256 MiB ao lado dos números do heap.

## Como corrigir

Dimensione o `-Xmx` abaixo do limite do contêiner, deixando espaço para a memória nativa (threads, classes, JIT, buffers diretos), ou use `-XX:MaxRAMPercentage` para o heap acompanhar o contêiner.

[← Todos os exemplos](../README.pt-BR.md)
