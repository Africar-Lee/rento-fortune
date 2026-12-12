#!/usr/bin/env bash
# Makes the self-signed certificate the game server uses for HTTPS on its own port (3001).
#
#   sudo bash deploy/make-self-signed-cert.sh <server IP or domain> [cert dir]
#
# The cert dir defaults to /opt/rento-certs, which deploy/docker-compose.prod.yml mounts into the
# container. It refuses to replace an existing certificate unless you pass --force, because a new
# certificate means every player has to accept (or install) it again.
# See deploy/HTTPS-SELF-SIGNED.md.
set -euo pipefail

FORCE=0
ARGS=()
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    *) ARGS+=("$arg") ;;
  esac
done
HOST="${ARGS[0]:-}"
DIR="${ARGS[1]:-/opt/rento-certs}"

if [ -z "$HOST" ]; then
  echo "usage: sudo bash $0 <server IP or domain> [cert dir] [--force]" >&2
  exit 2
fi
if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl is not installed (Ubuntu/Debian: apt install openssl; CentOS/Alibaba Cloud Linux: yum install openssl)" >&2
  exit 1
fi
if [ -e "$DIR/cert.pem" ] && [ "$FORCE" -ne 1 ]; then
  echo "$DIR/cert.pem already exists; keeping it. Pass --force to replace it (every player must accept the new one)." >&2
  openssl x509 -in "$DIR/cert.pem" -noout -subject -enddate -fingerprint -sha256 >&2
  exit 1
fi

if [[ "$HOST" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then SAN="IP:$HOST"; else SAN="DNS:$HOST"; fi

mkdir -p "$DIR"
CNF="$(mktemp)"
trap 'rm -f "$CNF"' EXIT
cat > "$CNF" <<CONF
[req]
distinguished_name = dn
prompt = no
x509_extensions = v3

[dn]
CN = $HOST
O = Rento Fortune self-signed

[v3]
subjectAltName = $SAN
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
CONF

# 825 days is the longest validity Apple devices accept for a server certificate.
openssl req -x509 -new -newkey rsa:2048 -nodes -sha256 -days 825 \
  -config "$CNF" -keyout "$DIR/key.pem.new" -out "$DIR/cert.pem.new" 2>/dev/null
chmod 600 "$DIR/key.pem.new"
chmod 644 "$DIR/cert.pem.new"
mv -f "$DIR/key.pem.new" "$DIR/key.pem"
mv -f "$DIR/cert.pem.new" "$DIR/cert.pem"

echo "Wrote $DIR/cert.pem and $DIR/key.pem"
openssl x509 -in "$DIR/cert.pem" -noout -subject -ext subjectAltName -enddate
# Separate call: some OpenSSL versions print a wrong fingerprint when -ext is in the same command.
openssl x509 -in "$DIR/cert.pem" -noout -fingerprint -sha256
echo
echo "Next: docker restart rento-fortune   (the server switches to https:// on start)"
