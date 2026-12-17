#!/usr/bin/env bash
# Auditoría separada F1, reverificación limitada de A-07 y A-08 (§4.3): regresión con el vigilante del reloj en marcha.
# Tres pasadas de `pnpm test:db`, `pnpm defects` completo, `pnpm check` en Windows y `pnpm test:audit`, en ese orden.
# No repite nada: un fallo queda en su registro y se decide después (mandato §5.3).
# Uso, desde la raíz y en Git Bash: bash db/test/audit/p5c/run-regression.sh <carpeta de registros>
set -u
OUT="$1"
source spikes/f1-riesgos/env.sh >/dev/null 2>&1
HEAD="$(git rev-parse --short HEAD)"
VERS="commit $HEAD (código = 42cad5b) | node $(node -v) | pnpm $(pnpm -v) | $(docker version --format 'Docker {{.Server.Version}}')"
step() { # registro, título, comando...
  local log="$OUT/$1" title="$2"; shift 2
  local t0; t0=$(date +%s)
  echo "## $title $(date -Iseconds)" >> "$log"
  "$@" > "$OUT/.tmp" 2>&1; local code=$?
  cat "$OUT/.tmp" >> "$log.full"
  grep -E "Test Files |Tests  |Duration|×|FAIL|casos clasificados|Base |detectados|DETECTADO|NO DETECTADO|Informe:|exit|error|Error" "$OUT/.tmp" | grep -vE "^\S+ DETECTADO \(" >> "$log"
  echo "exit=$code segundos=$(( $(date +%s) - t0 ))" >> "$log"
  echo "== $title: exit=$code"
}

echo "# pnpm test:db x3 | $VERS" > "$OUT/40-test-db-tres-pasadas.txt"
for i in 1 2 3; do step 40-test-db-tres-pasadas.txt "Pasada $i" pnpm test:db; done

echo "# pnpm defects | $VERS" > "$OUT/41-defects.txt"
step 41-defects.txt "pnpm defects" pnpm defects

echo "# pnpm check en Windows | $VERS" > "$OUT/50-check-windows.txt"
step 50-check-windows.txt "pnpm check" pnpm check

echo "# pnpm test:audit | $VERS" > "$OUT/60-test-audit.txt"
step 60-test-audit.txt "pnpm test:audit" pnpm test:audit
rm -f "$OUT/.tmp"
