# 06 · Espera na inicialização de classe (HotSpot)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`FeatureFlags` carrega as flags de um servidor de configuração remoto dentro do inicializador estático. A primeira thread que toca a classe executa o `<clinit>` (e trava na chamada remota); toda outra thread que usa `FeatureFlags` espera a inicialização terminar. No JDK 21 essas threads aparecem como **RUNNABLE** com a linha `- waiting on the Class initialization monitor for …`.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: "4 thread(s) esperam a inicialização de uma classe; http-nio-8080-exec-1 está dentro de <clinit>".
3. **Threads**: quatro threads RUNNABLE quase sem CPU — RUNNABLE aqui não quer dizer trabalhando.
4. Abra `http-nio-8080-exec-1`: a stack passa por `FeatureFlags.<clinit>` → `loadFromConfigServer`.

## O que a ferramenta mostra

- Espera na inicialização de classe: 4 threads, com `http-nio-8080-exec-1` dentro do `<clinit>`.

## Como corrigir

Não faça I/O em inicializadores estáticos. Carregue a configuração de forma preguiçosa com timeout, ou na subida, antes de aceitar tráfego. Se o `<clinit>` lançar exceção, a classe fica inutilizável (`NoClassDefFoundError`) até reiniciar.

[← Todos os exemplos](../README.pt-BR.md)
