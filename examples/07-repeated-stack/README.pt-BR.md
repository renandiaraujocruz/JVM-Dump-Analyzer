# 07 · Stack repetida

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

`PaymentGatewayClient.awaitSettlement` consulta o gateway a cada 500 ms até o pagamento liquidar. O gateway nunca responde, então uma thread de requisição fica para sempre na mesma stack. Ela não segura lock e ninguém espera por ela, então só a comparação entre amostras a revela.

## Artefatos

jstack-1.txt … jstack-3.txt — HotSpot 21, com 5 s de intervalo.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. **Visão geral → O que sabemos**: "http-nio-8080-exec-1 ficou com a mesma stack (TIMED_WAITING) em 3 amostras seguidas".
3. **Matriz thread × amostra**: filtre *Mesma stack = sim, em atividade* (as threads ociosas também repetem a stack, por isso ficam de fora); sobra só `http-nio-8080-exec-1`, e a linha dela fica da mesma cor em todas as colunas. Para ver quais threads passam pelo código da aplicação, busque `com.exemple`.
4. Abra a thread e veja **Nas outras amostras**: mesmo estado, mesmo topo, CPU parada → espera, não laço quente (compare com **08-high-cpu-thread**).

## O que a ferramenta mostra

- Stack repetida: `http-nio-8080-exec-1` (TIMED_WAITING) em 3 amostras.

## Como corrigir

Dê à consulta um prazo e um número máximo de tentativas e falhe a requisição (ou passe a espera para um callback assíncrono).

[← Todos os exemplos](../README.pt-BR.md)
