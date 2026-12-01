#!/bin/sh
set -eu

: "${JWT_SECRET:?Set JWT_SECRET in the environment (see .env.example)}"

# The project recommends a hexadecimal secret so it is safe to substitute into YAML.
case "$JWT_SECRET" in
  *[!a-fA-F0-9]*) echo "JWT_SECRET must contain only hexadecimal characters" >&2; exit 1 ;;
esac

sed "s/__JWT_SECRET__/${JWT_SECRET}/g" /kong/kong.yml > /tmp/kong.yml
export KONG_DECLARATIVE_CONFIG=/tmp/kong.yml
exec kong docker-start
