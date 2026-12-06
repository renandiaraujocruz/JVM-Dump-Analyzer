# 04 · Log serializando as requisições

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`AuditLog` grava uma linha de auditoria a cada checkout por um `java.util.logging.StreamHandler` cuja saída é um compartilhamento de rede lento. `StreamHandler.publish` é `synchronized`, então todas as threads de requisição fazem fila atrás da que está escrevendo.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, `jstack -l`.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que não sabemos**: a hipótese "A disputa em com.exemple.audit.AuditLog$1 envolve frames de logging…".
3. **Locks**: o lock disputado é o próprio handler (`AuditLog$1`, o `StreamHandler` anônimo).
4. Abra a detentora: a stack passa por `java.util.logging.StreamHandler.publish` até `AuditLog$SlowAuditStream.write`.

## O que a ferramenta mostra

- Contenção de lock: 7 threads esperando `com.exemple.audit.AuditLog$1`.
- Hipótese *log serializando threads* (regra `lock-de-log`).

## Como corrigir

Use um appender/handler assíncrono com fila limitada, grave a auditoria num arquivo local e envie à parte, ou reduza o volume de log no caminho crítico. O mesmo padrão aparece com o `FileAppender` do Logback, appenders síncronos do Log4j 2 e o JBoss LogManager.

[← Todos os exemplos](../README.pt-BR.md)
