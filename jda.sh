#!/usr/bin/env sh
# JVM Dump Analyzer — modo standalone (fora do Copilot). Requer Node.js 22+ no PATH.
set -eu
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22+ não encontrado no PATH. Instale em https://nodejs.org/ e execute de novo." >&2
  exit 1
fi
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 22 ]; then echo "Node.js $major encontrado; é necessário 22 ou superior." >&2; exit 1; fi
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$dir/standalone.mjs" "$@"