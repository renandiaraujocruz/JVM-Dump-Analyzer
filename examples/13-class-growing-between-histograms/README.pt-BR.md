# 13 · Classe crescendo sem recuar

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`SessionRegistry` adiciona uma `UserSession` a cada login e nunca a remove no logout nem por timeout. Histogramas são baratos (não precisam de heap dump) e, coletados ao longo do tempo, mostram o que não para de crescer.

## Artefatos

histo-1.txt … histo-3.txt — `jcmd <pid> GC.class_histogram` (HotSpot 21), com 8 s de intervalo. O comando faz um GC completo antes, então só objetos vivos entram na conta.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: os achados de crescimento apontam primeiro para `byte[]` e `String` — os tipos do JDK de que as sessões são feitas. É normal: arrays primitivos quase sempre lideram.
3. **Memória → Classes**: em *Pacote começa com* digite `com.exemple.` e marque *só as que crescem em todas as amostras*. Aparece `com.exemple.session.SessionRegistry$UserSession`, crescendo em todos os histogramas (7 500 → 19 500 → 31 500 instâncias).
4. Ordene por *Δ instâncias*: `UserSession` cresce junto com `byte[]` e `ConcurrentHashMap$Node`, o desenho de um mapa que só cresce.

## O que a ferramenta mostra

- Classe crescendo sem recuar: `byte[]` (+~55 MiB), `java.lang.String`, `Object[]`.
- Na tabela: `SessionRegistry$UserSession` crescendo nos 3 histogramas.

## Como corrigir

Remova as sessões no logout e expire-as por timeout (ou use um cache com limite de tamanho/TTL). Para provar *quem* as mantém vivas, gere um heap dump e use *Aprofundar* (veja **14-large-retainer**).

[← Todos os exemplos](../README.pt-BR.md)
