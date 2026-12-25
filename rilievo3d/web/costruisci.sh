#!/bin/sh
# Ricompone visore.js dai sorgenti in src/. Serve solo a chi modifica la visualizzazione; richiede Node.js.
set -e
cd "$(dirname "$0")"
npm ci --prefix src
src/node_modules/.bin/esbuild src/visore.js --bundle --minify --format=esm --legal-comments=linked --outfile=visore.js
