#!/usr/bin/env bash
# PostgreSQL 18 desechable: datos en memoria, solo 127.0.0.1:55432, sin tocar otras instancias.
# Uso: ./db.sh arriba | abajo
set -euo pipefail
cd "$(dirname "$0")"; N=saas-spike-pg18
case "${1:-}" in
arriba)
  [ -f .env ] || printf 'PG_ADMIN=%s\nPG_APP=%s\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 16)" > .env
  . ./.env
  docker rm -f "$N" >/dev/null 2>&1 || true
  MSYS_NO_PATHCONV=1 docker run -d --name "$N" -p 127.0.0.1:55432:5432 --tmpfs /var/lib/postgresql \
    -e POSTGRES_PASSWORD="$PG_ADMIN" -e POSTGRES_DB=spike postgres:18-alpine >/dev/null
  for _ in $(seq 60); do docker exec "$N" pg_isready -q -h 127.0.0.1 -U postgres -d spike && break; sleep 1; done
  docker exec -i "$N" psql -q -v ON_ERROR_STOP=1 -v clave_app="$PG_APP" -U postgres -d spike < sql/setup.sql
  docker exec "$N" psql -U postgres -d spike -Atc 'select version()' ;;
abajo) docker rm -f "$N" ;;
*) echo "arriba | abajo"; exit 1 ;;
esac
