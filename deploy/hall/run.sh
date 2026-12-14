#!/bin/sh
set -eu
cd "$HOME/hall"
docker run -d --name hall-gateway --restart unless-stopped --network host \
  --read-only --cap-drop ALL --security-opt no-new-privileges --memory 128m \
  --no-healthcheck --log-opt max-size=5m --log-opt max-file=2 \
  -v /opt/rento-certs:/tls:ro -v "$PWD/runtime:/gateway:ro" -w /gateway \
  --entrypoint node deploy-rento-fortune:latest gateway.mjs
