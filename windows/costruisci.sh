#!/usr/bin/env bash
# Costruisce IdroOre-Setup.exe su Linux. Servono node, go, python3 con Pillow e i pacchetti nsis e gcc-mingw-w64-x86-64.
#   bash windows/costruisci.sh [cartella di lavoro]      l'installatore finisce in dist/IdroOre-Setup.exe
set -euo pipefail
cd "$(dirname "$0")/.."
L=${1:-$PWD/dist/windows}
NODE=24.24.0 NODE_SHA=48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e
CF=v0.0.0-20261222173754-00b084f2a66c CF_NOME=2026.12.2
VERSIONE=$(node -p "require('./package.json').version")
mkdir -p "$L/scaricati"; rm -rf "$L/programma"; mkdir -p "$L/programma/licenze"

# node.exe ufficiale, controllato con l'impronta pubblicata su nodejs.org
[ -f "$L/scaricati/node-$NODE.exe" ] || curl -fsSL -o "$L/scaricati/node-$NODE.exe" "https://nodejs.org/dist/v$NODE/win-x64/node.exe"
echo "$NODE_SHA  $L/scaricati/node-$NODE.exe" | sha256sum -c --quiet
[ -f "$L/scaricati/LICENSE-node.txt" ] || curl -fsSL -o "$L/scaricati/LICENSE-node.txt" "https://raw.githubusercontent.com/nodejs/node/v$NODE/LICENSE"

# cloudflared dal suo codice; go controlla ogni pezzo con go.sum
if [ ! -f "$L/scaricati/cloudflared-$CF_NOME.exe" ]; then
  go mod download "github.com/cloudflare/cloudflared@$CF"
  M=$(go env GOMODCACHE)/github.com/cloudflare/cloudflared@$CF
  (cd "$M" && GOFLAGS=-mod=readonly GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.Version=$CF_NOME -X github.com/cloudflare/cloudflared/cmd/cloudflared/updater.BuiltForPackageManager=IdroOre" -o "$L/scaricati/cloudflared-$CF_NOME.exe" ./cmd/cloudflared)
  cp "$M/LICENSE" "$L/scaricati/LICENSE-cloudflared.txt"
fi

npx vite build --logLevel warn
npx esbuild server/node/main.ts --bundle --platform=node --format=esm --target=node24 --minify-whitespace --legal-comments=eof --banner:js="import{createRequire as __r}from'node:module';const require=__r(import.meta.url);" --outfile="$L/programma/server.mjs" --log-level=warning
cp -r dist/web "$L/programma/web"
rm -f "$L/programma/web/IdroOre.apk"
if [ -f dist/IdroOre.apk ]; then cp dist/IdroOre.apk "$L/programma/web/"; else echo 'Attenzione: manca dist/IdroOre.apk (vedi android/costruisci.sh)' >&2; fi
cp "$L/scaricati/node-$NODE.exe" "$L/programma/node.exe"
cp "$L/scaricati/cloudflared-$CF_NOME.exe" "$L/programma/cloudflared.exe"
cp "$L/scaricati/"LICENSE-*.txt "$L/programma/licenze/"

node windows/icona.mjs web/public/icona-512.png "$L/idroore.ico"
cp windows/idroore.manifest "$L/"
x86_64-w64-mingw32-windres -I "$L" -DVERSIONE="\\\"$VERSIONE\\\"" -DVERSIONE_NUM="${VERSIONE//./,}" windows/idroore.rc -O coff -o "$L/idroore.res"
x86_64-w64-mingw32-gcc -O2 -Wall -Wextra -municode -mwindows -static -s windows/idroore.c "$L/idroore.res" -o "$L/programma/IdroOre.exe" -lws2_32 -lshell32 -lole32 -luuid -ladvapi32

# VELOCE=1 comprime meno: per le prove.
makensis -V2 ${VELOCE:+-DVELOCE} -INPUTCHARSET UTF8 -DVERSIONE="$VERSIONE" -DCOSTRUZIONE="$L" -DUSCITA="$PWD/dist/IdroOre-Setup.exe" windows/installa.nsi
ls -la dist/IdroOre-Setup.exe
