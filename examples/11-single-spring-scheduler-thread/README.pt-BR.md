# 11 · Agendador do Spring com uma thread só

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

O `TaskScheduler` padrão do Spring Boot tem **uma** thread (`scheduling-1`). `ReconciliationJob` roda por minutos nela, então todo outro método `@Scheduled` da aplicação atrasa até ele terminar.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que não sabemos**: "Só existe scheduling-1 e ela está RUNNABLE executando código: todas as tarefas @Scheduled esperam por ela".
3. **Threads**, filtro *Papel = scheduler*: uma única thread.
4. O achado de CPU mostra que ela está ocupada o tempo todo.

## O que a ferramenta mostra

- Hipótese: agendador com uma thread só (regra `scheduling-unico`).
- CPU e stack repetida para `scheduling-1`.

## Como corrigir

Configure `spring.task.scheduling.pool.size` > 1, ou rode jobs longos num executor próprio (`@Async` / um `ThreadPoolTaskScheduler` dedicado).

[← Todos os exemplos](../README.pt-BR.md)
