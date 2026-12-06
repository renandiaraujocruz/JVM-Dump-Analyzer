#!/usr/bin/env sh
# JVM Dump Analyzer em contêiner (Docker), para máquinas sem Node.js. Requer apenas o Docker.
#
#   ./jda-docker.sh                         # compartilha a pasta examples do repositório
#   ./jda-docker.sh ~/dumps /var/incidentes # compartilha as pastas onde ficam os seus dumps
#   JDA_PORT=47200 ./jda-docker.sh ~/dumps
#
# As pastas são compartilhadas só para leitura. Dentro do canvas você continua vendo e digitando os caminhos do
# seu computador: JDA_PATH_MAP diz ao canvas como cada pasta aparece dentro do contêiner.
# Os casos ficam na mesma pasta de dados do modo nativo (~/.copilot/extension-data/jvm-dump-analyzer).
# A análise profunda de heap dumps (Eclipse MAT) também funciona: o canvas usa o Docker do seu computador (pelo
# socket do Docker) para iniciar o MAT em outro contêiner. Na primeira vez o script constrói a imagem do canvas
# (Node.js + cliente do Docker, a partir de container/Dockerfile); sem internet, usa node:22-alpine sem essa análise.
set -eu
command -v docker >/dev/null 2>&1 || { echo 'Docker não encontrado no PATH. Instale o Docker e tente de novo.' >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo 'O Docker não respondeu. Ele está em execução?' >&2; exit 1; }

repo=$(cd "$(dirname "$0")" && pwd)
port=${JDA_PORT:-47123}
image=${JDA_IMAGE:-}
data="${COPILOT_HOME:-$HOME/.copilot}/extension-data/jvm-dump-analyzer"
mkdir -p "$data"
[ "$#" -eq 0 ] && set -- "$repo/examples"

map=''
set_mounts=''
used=' '
# imagem com o cliente do Docker, para a análise profunda (MAT) usar o Docker deste computador
if [ -z "$image" ]; then
  image=jda-canvas:node22-docker
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    echo 'Preparando a imagem do canvas (só na primeira vez)...'
    docker build -q -t "$image" "$repo/container" >/dev/null || { echo 'Aviso: não foi possível construir a imagem do canvas; seguindo sem a análise profunda de heap dumps.' >&2; image=node:22-alpine; }
  fi
fi
sock=/var/run/docker.sock
case "${DOCKER_HOST:-}" in unix://*) sock=${DOCKER_HOST#unix://} ;; esac

echo 'Pastas compartilhadas (somente leitura):'
for f in "$@"; do
  full=$(cd "$f" 2>/dev/null && pwd) || { echo "Não é uma pasta: $f" >&2; exit 1; }
  name=$(basename "$full" | tr -c 'A-Za-z0-9._-\n' '_')
  [ -n "$name" ] || name=pasta
  base=$name; i=2
  while case "$used" in *" $name "*) true ;; *) false ;; esac; do name="$base-$i"; i=$((i + 1)); done
  used="$used$name "
  map="${map:+$map;}$full=/mnt/$name"
  set_mounts="$set_mounts
$full:/mnt/$name:ro"
  echo "  $full  ->  /mnt/$name"
done
echo "Abra http://127.0.0.1:$port/?instance=standalone  (Ctrl+C para encerrar)"

# monta os -v um a um (nomes de pasta podem ter espaços)
# -it só com terminal interativo (o agente executa o script sem terminal)
tty=''; [ -t 0 ] && [ -t 1 ] && tty=-it
set -- run --rm ${tty:+$tty} --name "jda-canvas-$port" -p "127.0.0.1:$port:$port" \
  -e "JDA_PORT=$port" -e JDA_BIND_HOST=0.0.0.0 -e JDA_PUBLIC_HOST=127.0.0.1 \
  -e JDA_RUNTIME=container -e JDA_DATA_DIR=/data -e "JDA_PATH_MAP=$map" \
  -v "$repo:/app:ro" -v "$data:/data"
if [ "$image" != node:22-alpine ] && [ -S "$sock" ]; then
  set -- "$@" -v "$sock:/var/run/docker.sock" -e "JDA_DATA_HOST=$data" -e "JDA_ENGINE_USER=$(id -u):$(id -g)"
fi
IFS='
'
for m in $set_mounts; do [ -n "$m" ] && set -- "$@" -v "$m"; done
unset IFS
exec docker "$@" "$image" node /app/standalone.mjs
