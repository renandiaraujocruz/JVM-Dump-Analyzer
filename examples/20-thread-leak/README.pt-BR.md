# 20 · Vazamento de threads

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`NotificationSender.sendAsync` cria uma **thread nova** para cada notificação e nunca as limita. O número de threads vai de ~60 para ~460, e cada thread custa memória de pilha fora do heap.

## Artefatos

jstack-1.txt, jstack-2.txt e nmt-1.txt, nmt-2.txt — HotSpot 21, coletados antes e depois de o vazamento crescer. Anexe os arquivos `-1` antes dos `-2`.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → Amostras de threads**: a coluna *Threads* salta entre os dois dumps.
3. **Threads**, agrupar por stack: centenas de threads `notification-sender-N` com a mesma stack (`NotificationSender.deliver`).
4. **Heap vs. nativo → Variação entre coletas NMT**: a categoria *Thread* cresce (+~42 MiB comprometidos); o tile *Threads* mostra o número de threads do NMT.

## O que a ferramenta mostra

- **Número de threads crescendo** (regra `threads-crescem`): 70 → 470 threads; `notification-sender` foi de 40 para 440.
- Memória nativa crescendo: *Thread* +~42 MiB (regra `nmt-cresce`).
- Stack repetida para as threads `notification-sender-*`.

## Como corrigir

Use um executor limitado (`Executors.newFixedThreadPool` / um `ThreadPoolTaskExecutor` com fila limitada) em vez de `new Thread` por tarefa.

[← Todos os exemplos](../README.pt-BR.md)
