# 03 · Contenção de lock (JBoss EAP)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

A mesma contenção no `PriceCache`, num pool de requisições do EAP. No EAP o pool `default task` é compartilhado por todos os deployments do servidor (`task-max-threads` no subsystem io), então um único lock lento pode deixar outras aplicações sem threads também.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`, nomes de thread do EAP (`default task-N`).

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → Perfil de plataforma**: JBoss EAP / WildFly; as threads recebem o papel *request-worker*.
3. **Threads**, agrupar por stack: um grupo de 7 threads BLOCKED com o mesmo frame no topo.
4. Siga o mesmo caminho do caso Spring Boot: Locks → detentora → Código envolvido.

## O que a ferramenta mostra

- Contenção de lock: 7 threads esperando `com.exemple.catalog.PriceCache`, detido por `default task-1`.

## Como corrigir

Igual ao Spring Boot. Confira também se o tamanho do pool (`task-max-threads`) só esconde o problema, pondo mais threads para esperar.

[← Todos os exemplos](../README.pt-BR.md)
