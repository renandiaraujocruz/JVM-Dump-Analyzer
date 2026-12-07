# Heap engine for JVM Dump Analyzer: Eclipse MAT 1.17 (HPROF) + OpenJ9 jdmpview (PHD) on IBM Semeru 21.
# Built once by the extension (docker build --label jda=1). Jobs run with --network none, so everything is fetched here.
FROM ibm-semeru-runtimes:open-21-jdk

ARG MAT_URL=https://download.eclipse.org/mat/1.17.0/rcp/MemoryAnalyzer-1.17.0.20260601-linux.gtk.x86_64.zip
ARG MAT_SHA256=e1ea80a7984d411e4c4d7dfbab092da9255f7b772d681a256a61049bcc883767

RUN set -eux; \
    arch="$(dpkg --print-architecture)"; \
    if [ "$arch" != "amd64" ]; then echo "JDA: imagem do motor suporta apenas amd64 (arquitetura: $arch)"; exit 1; fi; \
    apt-get update; apt-get install -y --no-install-recommends unzip; rm -rf /var/lib/apt/lists/*; \
    curl -LfsSo /tmp/mat.zip "$MAT_URL"; \
    echo "$MAT_SHA256  /tmp/mat.zip" | sha256sum -c -; \
    unzip -q /tmp/mat.zip -d /opt; rm /tmp/mat.zip; \
    ls /opt/mat/plugins/org.eclipse.equinox.launcher_*.jar

COPY run-mat.sh run-phd.sh run-oql.sh jda.xml phd.cmds /opt/jda/
RUN chmod -R a+rX /opt/jda /opt/mat
