#!/usr/bin/env bash
set -euo pipefail
export COPYFILE_DISABLE=1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/shared "$work"/server "$work"/client "$work"/maps
printf '{"name":"rento-fortune","private":true,"type":"module","workspaces":["shared","server"]}\n' > "$work"/package.json
cp shared/package.json "$work"/shared/
cp -r shared/dist "$work"/shared/
cp server/package.json "$work"/server/
cp -r server/dist "$work"/server/
cp -r client/dist "$work"/client/
cp maps/*.map.json maps/map.schema.json "$work"/maps/
mkdir -p "$work"/deploy
cp deploy/{Dockerfile.prod,docker-compose.prod.yml,healthcheck.mjs} .github/ci/verify.cjs "$work"/deploy/
printf '%s\n' "$1" > "$work"/server/dist/deploy-revision
tar -czf bundle.tar.gz -C "$work" .
