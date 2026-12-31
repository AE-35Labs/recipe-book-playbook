#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist/server dist/.openai dist/drizzle
node scripts/bundle.mjs
if [[ -f .openai/hosting.json ]]; then
  cp .openai/hosting.json dist/.openai/hosting.json
else
  cp .openai/hosting.example.json dist/.openai/hosting.json
fi
cp drizzle/*.sql dist/drizzle/
