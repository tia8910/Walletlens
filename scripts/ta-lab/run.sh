#!/bin/sh
# Bundles the lab with the app's own modules, then runs it.
cd "$(dirname "$0")" || exit 1
export LAB_DIR="$PWD"
../../client/node_modules/.bin/esbuild lab.mjs --bundle --platform=node --format=cjs --outfile=data/lab.cjs --log-level=error && node data/lab.cjs "$@"
