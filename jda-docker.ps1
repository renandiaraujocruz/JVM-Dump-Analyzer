# JVM Dump Analyzer em contêiner (Docker), para máquinas sem Node.js. Requer apenas o Docker.
#
#   ./jda-docker.ps1                          # compartilha a pasta examples do repositório
#   ./jda-docker.ps1 C:\dumps D:\incidentes   # compartilha as pastas onde ficam os seus dumps
#   ./jda-docker.ps1 C:\dumps -Port 47200
#
# As pastas são compartilhadas só para leitura. Dentro do canvas você continua vendo e digitando os caminhos do
# seu computador (C:\dumps\...): JDA_PATH_MAP diz ao canvas como cada pasta aparece dentro do contêiner.
# Os casos ficam na mesma pasta de dados do modo nativo (~\.copilot\extension-data\jvm-dump-analyzer).
# A análise profunda de heap dumps (Eclipse MAT) também funciona: o canvas usa o Docker do seu computador (pelo
# socket do Docker) para iniciar o MAT em outro contêiner. Na primeira vez o script constrói a imagem do canvas
# (Node.js + cliente do Docker, a partir de container/Dockerfile); sem internet, usa node:22-alpine sem essa análise.
param(
    [Parameter(Position = 0, ValueFromRemainingArguments = $true)] [string[]] $Folders = @(),
    [int] $Port = $(if ($env:JDA_PORT) { [int]$env:JDA_PORT } else { 47123 }),
    [string] $Image = ''
)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Write-Error 'Docker não encontrado no PATH. Instale o Docker Desktop e tente de novo.'; exit 1 }
& docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) { Write-Error 'O Docker não respondeu. O Docker Desktop está aberto?'; exit 1 }

$repo = $PSScriptRoot
if (-not $Folders -or $Folders.Count -eq 0) { $Folders = @(Join-Path $repo 'examples') }
$home_ = if ($env:COPILOT_HOME) { $env:COPILOT_HOME } else { Join-Path $HOME '.copilot' }
$data = Join-Path $home_ 'extension-data\jvm-dump-analyzer'
New-Item -ItemType Directory -Force -Path $data | Out-Null

$mounts = @()
$map = @()
$used = @{}
foreach ($f in $Folders) {
    $full = (Resolve-Path -LiteralPath $f.Trim('"', "'")).ProviderPath.TrimEnd('\')
    if (-not (Test-Path -LiteralPath $full -PathType Container)) { Write-Error "Não é uma pasta: $full"; exit 1 }
    $name = ((Split-Path -Leaf $full) -replace '[^A-Za-z0-9._-]', '_')
    if (-not $name) { $name = 'pasta' }
    $base = $name; $i = 2
    while ($used.ContainsKey($name)) { $name = "$base-$i"; $i++ }
    $used[$name] = $true
    $mounts += @('-v', "${full}:/mnt/${name}:ro")
    $map += "$full=/mnt/$name"
}

# Imagem com o cliente do Docker, para a análise profunda (MAT) usar o Docker deste computador
$engine = @()
if (-not $Image) {
    $Image = 'jda-canvas:node22-docker'
    & docker image inspect $Image *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Preparando a imagem do canvas (só na primeira vez)..."
        & docker build -q -t $Image (Join-Path $repo 'container') | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Warning 'Não foi possível construir a imagem do canvas; seguindo sem a análise profunda de heap dumps.'; $Image = 'node:22-alpine' }
    }
}
if ($Image -ne 'node:22-alpine') { $engine = @('-v', '/var/run/docker.sock:/var/run/docker.sock', '-e', "JDA_DATA_HOST=$data") }

Write-Host "Pastas compartilhadas (somente leitura):"
foreach ($m in $map) { $h, $l = $m -split '=(?=/mnt/)'; Write-Host "  $h  ->  $l" }
Write-Host "Abra http://127.0.0.1:$Port/?instance=standalone  (Ctrl+C para encerrar)"

# -it só com terminal interativo (o agente executa o script sem terminal)
$tty = if (-not [Console]::IsInputRedirected -and -not [Console]::IsOutputRedirected) { @('-it') } else { @() }
$args_ = @('run', '--rm') + $tty + @('--name', "jda-canvas-$Port",
    '-p', "127.0.0.1:${Port}:${Port}",
    '-e', "JDA_PORT=$Port", '-e', 'JDA_BIND_HOST=0.0.0.0', '-e', 'JDA_PUBLIC_HOST=127.0.0.1',
    '-e', 'JDA_RUNTIME=container', '-e', 'JDA_DATA_DIR=/data', '-e', "JDA_PATH_MAP=$($map -join ';')",
    '-v', "${repo}:/app:ro", '-v', "${data}:/data") + $engine + $mounts + @($Image, 'node', '/app/standalone.mjs')
& docker @args_
exit $LASTEXITCODE
