# 14 · Grande retentor (heap dump)

[English](README.md) · **Português**

> Caso de exemplo do JVM Dump Analyzer. O código da aplicação é fictício (pacote `com.exemple`); os artefatos foram gerados por JVMs reais.

## O problema

Duas coisas seguram a maior parte do heap: `ImportJob` lê um arquivo de importação inteiro numa `List` mantida por uma **variável local** da thread `batch-import-1`, e `ProductCatalog` guarda todos os produtos num mapa **estático** que nunca é esvaziado.

## Artefatos

heap.hprof (~11 MB) — `jcmd <pid> GC.heap_dump`, HotSpot 21, `-Xmx48m`.

## Como encontrar com a ferramenta

1. Crie um caso, abra **Artefatos** e arraste os arquivos desta pasta (ou anexe-os por caminho — veja [como usar os exemplos](../README.pt-BR.md#como-usar-um-caso)).
2. Anexe `heap.hprof` e clique em **Aprofundar** (precisa de Docker; a primeira execução constrói a imagem do MAT). Espere *concluído*.
3. **Visão geral → O que sabemos**: "A thread batch-import-1 retém 2.6 MiB (33.4% do heap)" e "jdk.internal.loader.ClassLoaders$AppClassLoader… retém 3.9 MiB (51% do heap); não atribuível a uma thread".
4. **Memória → Da memória ao código**: as linhas de `batch-import-1` mostram o `ArrayList` com o frame `ImportJob.run` — o método que o mantém.
5. **Memória → Maiores retentores**: o class loader retém tudo o que é alcançável por campos estáticos. O tamanho vem de `ProductCatalog.PRODUCTS`; abra **Suspeitos de vazamento (MAT)** para ver o caminho do class loader até o mapa.

## O que a ferramenta mostra

- Grande retentor atribuído à thread `batch-import-1` (~33%).
- Grande retentor não atribuível a uma thread: o class loader da aplicação (~51%), que segura o mapa estático de `ProductCatalog`.

## Como corrigir

Leia o arquivo de importação em streaming em vez de carregá-lo inteiro; limite o catálogo com um cache (tamanho/TTL) ou carregue produtos sob demanda.

[← Todos os exemplos](../README.pt-BR.md)
