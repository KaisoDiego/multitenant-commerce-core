#!/usr/bin/env bash
# Auditoría separada F1, reverificación de A-05 (§4.4): pnpm check en Linux sobre el árbol del commit de cierre.
# Árbol obtenido con `git archive` (sin .git ni .env), montado en solo lectura y copiado dentro; sin el socket de Docker.
# Red solo para la descarga autorizada por el usuario (la misma que D-KIT-054, punto 4): pnpm@12.29.0 (packageManager)
# y las dependencias del lockfile tal como está. Sin apk ni git.
# Uso, en Git Bash: bash db/test/audit/p5b/check-linux.sh <commit> <carpeta temporal> <registro>
set -u
COMMIT="$1"; TMP="$2"; LOG="$3"
rm -rf "$TMP"; mkdir -p "$TMP/tree"
git archive "$COMMIT" | tar -x -C "$TMP/tree"
{
  echo "# pnpm check en Linux: árbol de $COMMIT (git archive, sin .git), node:26.15.0-alpine, sin el socket de Docker, $(date -u -Iseconds)"
  echo "# Red solo para la descarga autorizada por el usuario (igual que D-KIT-054, punto 4): pnpm@12.29.0 (packageManager) y las dependencias del lockfile tal como está. Sin apk ni git."
  MSYS_NO_PATHCONV=1 docker run --rm --name saas-audit-linux -v "$(cygpath -w "$TMP/tree"):/src:ro" node:26.15.0-alpine sh -c '
    uname -srm; node -v
    [ -S /var/run/docker.sock ] && echo "socket de Docker MONTADO" || echo "socket de Docker no montado"
    cp -a /src /w && cd /w
    npm install -g --silent pnpm@12.29.0 >/dev/null 2>&1; pnpm -v
    sha256sum pnpm-lock.yaml
    pnpm install --frozen-lockfile 2>&1 | tail -4
    sha256sum pnpm-lock.yaml
    pnpm check; echo "exit=$?"'
} > "$LOG" 2>&1
rm -rf "$TMP"
grep -E "Tests |Test Files|exit=|socket" "$LOG"
