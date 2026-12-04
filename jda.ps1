# JVM Dump Analyzer — modo standalone (fora do Copilot). Requer Node.js 22+ no PATH.
$ErrorActionPreference = 'Stop'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Error 'Node.js 22+ não encontrado no PATH. Instale em https://nodejs.org/ e execute de novo.'
    exit 1
}
$major = [int]((& node -p 'process.versions.node.split(".")[0]'))
if ($major -lt 22) { Write-Error "Node.js $major encontrado; é necessário 22 ou superior."; exit 1 }
& node (Join-Path $PSScriptRoot 'standalone.mjs') @args
exit $LASTEXITCODE