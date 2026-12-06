# 15 · Piso após Full GC subindo

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

O mesmo vazamento de sessões do caso 13, visto pelo GC log. Depois de cada GC completo (`Pause Full (System.gc())`) o heap que sobra é um pouco maior: 6 MB, 8 MB, 11 MB … 49 MB. Lixo voltaria ao mesmo piso; um vazamento continua subindo.

## Artefatos

gc.log — `-Xlog:gc:file=gc.log:time,uptime,level,tags`, HotSpot 21 (G1), ~30 s.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: "O heap após GC completo subiu em 21 coletas seguidas (piso crescente)".
3. **Heap vs. nativo → GC**: no gráfico, a linha azul (heap depois do GC) sobe sem parar; os pontos vermelhos são as Full GCs.
4. O tile *Piso após Full GC* mostra **subindo** em âmbar.

## O que a ferramenta mostra

- Piso após Full GC subindo (regra `gc-piso`).

## Como corrigir

Descubra quem retém a memória com histogramas ao longo do tempo (caso 13) e um heap dump (caso 14). Atenção: um cache aquecendo também eleva o piso por um tempo — um vazamento nunca para.

[← Todos os exemplos](../README.pt-BR.md)
