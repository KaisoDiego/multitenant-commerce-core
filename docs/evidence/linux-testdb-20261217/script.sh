#!/bin/bash
# pnpm test:db en Ubuntu WSL sobre una copia limpia de main. Autorizado por el usuario el 2026-12-17.
set -u
OUT="<carpeta temporal de la sesión>"
export PATH="$HOME/.local/saas-node/bin:$PATH"
W="$HOME/saas-linux-testdb"
rm -rf "$W"
git clone -q /mnt/c/saas-comercios "$W" && cd "$W" && git checkout -q main
{
  echo "# pnpm test:db en Ubuntu WSL, copia limpia, $(date -Is)"
  uname -sr; grep PRETTY_NAME /etc/os-release; echo "node $(node --version), pnpm $(pnpm --version), docker $(docker version --format '{{.Server.Version}}')"
  echo "commit $(git rev-parse --short HEAD)"
} > "$OUT/test-db-env.txt"
S=$(date +%s); pnpm install --frozen-lockfile > "$OUT/install.txt" 2>&1; echo "install exit=$? secs=$(( $(date +%s)-S ))" >> "$OUT/test-db-env.txt"
S=$(date +%s); pnpm build > "$OUT/build.txt" 2>&1; echo "build exit=$? secs=$(( $(date +%s)-S ))" >> "$OUT/test-db-env.txt"
S=$(date +%s); pnpm test:db > "$OUT/test-db.txt" 2>&1; echo "test:db exit=$? secs=$(( $(date +%s)-S ))" >> "$OUT/test-db-env.txt"
echo "leftover containers: $(docker ps -a --filter name=saas-test --format '{{.Names}}' | tr '\n' ' ')" >> "$OUT/test-db-env.txt"
# pnpm check del refactor (N2 del PR), en la misma copia limpia
git checkout -q 2ebbb96 && echo "check commit $(git rev-parse --short HEAD)" >> "$OUT/test-db-env.txt"
S=$(date +%s); pnpm install --frozen-lockfile > "$OUT/install-2.txt" 2>&1; pnpm check > "$OUT/check-refactor.txt" 2>&1; echo "check exit=$? secs=$(( $(date +%s)-S ))" >> "$OUT/test-db-env.txt"
