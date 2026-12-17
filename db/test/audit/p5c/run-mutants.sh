#!/usr/bin/env bash
# Auditoría separada F1, reverificación limitada de A-07 y A-08 (§4.1 y §4.2).
# - M2 (A-07): el mutante de mi informe anterior, generado por db/test/audit/p5b/mutants.ts, contra el control nuevo.
# - O1, L25-L35: mutantes SQL de db/test/audit/p5c/mutants.ts, instalados con DEFECT_SQL.
# - O2 y O3: el orden de la lista de movimientos (packages/db/src/inventory.ts) pasa a ascendente; O3 invierte además el
#   cursor. Es un archivo: se cambia en esta copia de auditoría y se restaura con `git checkout`, como hace `pnpm defects`
#   con su diario.
# Cada mutante de A-08 se ejecuta sobre la prueba actual (42cad5b) y sobre su versión anterior (d8d2400), copiada junto a
# ella con el sufijo .d8d2400.test.ts y borrada al terminar. Ningún archivo versionado queda cambiado.
# Uso, desde la raíz y en Git Bash: bash db/test/audit/p5c/run-mutants.sh <carpeta de registros>
set -u
OUT="$1"; M="$OUT/mutantes"
source spikes/f1-riesgos/env.sh >/dev/null 2>&1
node db/test/audit/p5b/mutants.ts "$M" >/dev/null
node db/test/audit/p5c/mutants.ts "$M" >/dev/null
old() { echo "${1%.test.ts}.d8d2400.test.ts"; } # ruta de la copia de d8d2400 de una prueba, junto a la actual
vt() { # registro, filtro, archivos...
  local log="$1" filter="$2"; shift 2
  echo "\$ DEFECT_SQL=<${DEFECT_SQL:+set}> pnpm exec vitest run --config vitest.db.config.ts $* ${filter:+-t \"$filter\"} --reporter=verbose" >> "$log"
  if [ -n "$filter" ]; then pnpm exec vitest run --config vitest.db.config.ts "$@" -t "$filter" --reporter=verbose; else pnpm exec vitest run --config vitest.db.config.ts "$@" --reporter=verbose; fi 2>&1 \
    | grep -E "✓|×|Tests |Test Files |AssertionError|Expected|Received|^\s+[-+] " | grep -v "↓" >> "$log"
}
sqlrun() { # id, filtro, archivos...
  local id="$1" filter="$2" f="$OUT/$3"; shift 3
  echo "# Mutante $id ($M/$id.sql) | commit $(git rev-parse --short HEAD) | $(date -Iseconds)" > "$f"
  export DEFECT_SQL; DEFECT_SQL="$(cat "$M/$id.sql")"
  vt "$f" "$filter" "$@"
  unset DEFECT_SQL
  echo "== $id"; grep -E "×|Tests " "$f"
}

SA="db/test/support-access.test.ts"; PSA="apps/platform/test/db/support-access.test.ts"; INV="apps/api/test/db/inventory.test.ts"
SA_OLD="$(old "$SA")"; PSA_OLD="$(old "$PSA")"; INV_OLD="$(old "$INV")"
for f in "$SA" "$PSA" "$INV"; do git show "d8d2400:$f" > "$(old "$f")"; done

# A-07
sqlrun M2-update_tenant-repeticion-escribe-tenants "guard.update_tenant" 20-mutante-M2.txt db/test/retry-authorization.test.ts

# A-08: orden de los permisos propios
sqlrun O1-own_support_grants-ascendente "" 31-mutante-O1-actual.txt "$SA" "$PSA"
sqlrun O1-own_support_grants-ascendente "" 31-mutante-O1-d8d2400.txt "$SA_OLD" "$PSA_OLD"

# A-08: resolución del límite de 30 s
for L in 25 28 32 35; do
  sqlrun "L$L-support_tenant-${L}s" "B6-29" "32-mutante-L$L-actual.txt" "$SA"
  sqlrun "L$L-support_tenant-${L}s" "B6-29" "32-mutante-L$L-d8d2400.txt" "$SA_OLD"
done

# A-08: orden de la lista de movimientos (archivo). O2 invierte solo el orden; O3 invierte también el cursor, de modo que
# la paginación sigue siendo coherente y solo cambia la dirección («fecha descendente», diseño F1-B8 §549).
SRC="packages/db/src/inventory.ts"
ORDER_D='.orderBy("m.created_at", "desc").orderBy("m.id", "desc")'
ORDER_A='.orderBy("m.created_at", "asc").orderBy("m.id", "asc")'
CURSOR_D='(m.created_at, m.id) < ('
CURSOR_A='(m.created_at, m.id) > ('
edit() { node -e 'const fs=require("fs");const [f,b,a]=process.argv.slice(1);const t=fs.readFileSync(f,"utf8");if(t.split(b).length!==2)throw new Error("anclaje");fs.writeFileSync(f,t.replace(b,()=>a))' "$SRC" "$1" "$2"; }
tsrun() { # id
  for v in actual d8d2400; do
    local f="$OUT/33-mutante-$1-$v.txt" file="$INV"; [ "$v" = d8d2400 ] && file="$INV_OLD"
    { echo "# Mutante $1 sobre $SRC | commit $(git rev-parse --short HEAD) | $(date -Iseconds)"; git diff -U0 -- "$SRC" | grep -E "^[-+] "; } > "$f"
    vt "$f" "" "$file"
    echo "== $1 $v"; grep -E "×|Tests " "$f"
  done
}
edit "$ORDER_D" "$ORDER_A"; tsrun O2; git checkout -- "$SRC"
edit "$ORDER_D" "$ORDER_A"; edit "$CURSOR_D" "$CURSOR_A"; tsrun O3; git checkout -- "$SRC"

rm -f "$SA_OLD" "$PSA_OLD" "$INV_OLD"
echo "== estado de la copia tras los mutantes"; git status --short
