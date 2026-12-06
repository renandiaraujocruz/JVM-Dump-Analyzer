# 18 · Heap perto do limite

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

Um cache de relatórios mantém cerca de 50 MiB vivos num heap de 64 MiB, enquanto as requisições seguem alocando dados de vida curta. Não há achado automático para isso: é algo que você lê na vista **Heap vs. nativo**.

## Artefatos

gc.log e nmt-summary.txt — HotSpot 21, `-Xmx64m`, ~50 MiB mantidos vivos por um cache de relatórios.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Heap vs. nativo → Números-chave**: *Heap em uso* (do GC log) está perto do *Limite do heap (-Xmx)* (do NMT: Java Heap reservado = 64 MiB).
3. **Heap: em uso × comprometido × limite**: a barra azul quase alcança a cinza.
4. **GC**: milhares de pausas em ~15 s (sobrecarga em torno de 36%), e o heap depois de cada GC quase não cai — sobra pouco espaço para trabalhar.

## O que a ferramenta mostra

- **Heap perto do seu tamanho** (regra `heap-perto-limite`): depois de cada GC o heap nunca fica abaixo de ~52 MiB, 81% do heap de 64 MiB.
- **Sobrecarga de GC** (regra `gc-sobrecarga`): as pausas tomam cerca de um terço do tempo — consequência de tão pouco espaço livre.
- O gráfico *Heap antes e depois de cada GC* mostra o piso plano e perto do tamanho do heap.
- NMT: a maior área nativa é *GC* (as estruturas do próprio coletor).

## Como corrigir

Ou o heap é pequeno para o conjunto vivo (aumente `-Xmx` e o limite do contêiner juntos), ou o cache é grande demais (limite-o). Um `OutOfMemoryError` é o próximo passo se nada mudar.

[← Todos os exemplos](../README.pt-BR.md)
