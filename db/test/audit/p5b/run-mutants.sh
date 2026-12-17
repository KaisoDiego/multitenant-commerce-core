#!/usr/bin/env bash
# Auditoría separada F1, reverificación de A-05 (§4.2): cada mutante se instala con DEFECT_SQL (el mecanismo de
# `pnpm defects`) en las bases desechables de las pruebas indicadas. Ningún archivo del repositorio cambia.
# Uso, desde la raíz y en Git Bash: bash db/test/audit/p5b/run-mutants.sh <carpeta de registros>
set -u
OUT="$1"; M="$OUT/mutantes"
source spikes/f1-riesgos/env.sh >/dev/null 2>&1
node db/test/audit/p5b/mutants.ts "$M" >/dev/null
KEEP="$(mktemp)"; cp "$OUT/20-accept-invitation-a05.txt" "$KEEP"

run() { # mutante, filtro de -t
  local id="$1" filter="$2" f="$OUT/22-mutante-$1.txt"
  export DEFECT_SQL; DEFECT_SQL="$(cat "$M/$id.sql")"
  {
    echo "# Mutante $id ($M/$id.sql) | commit $(git rev-parse --short HEAD) | $(date -Iseconds)"
    for spec in "vitest.db.config.ts db/test/retry-authorization.test.ts" "vitest.audit.config.ts db/test/audit/p5.audit.test.ts" "vitest.audit.config.ts db/test/audit/p5b.audit.test.ts"; do
      set -- $spec
      local t="$filter"
      if [ "$2" = "db/test/audit/p5b.audit.test.ts" ]; then [ "$filter" != "accept_invitation" ] && continue; t="A-05"; fi
      echo "\$ DEFECT_SQL=<$id> pnpm exec vitest run --config $1 $2 -t \"$t\" --reporter=verbose"
      pnpm exec vitest run --config "$1" "$2" -t "$t" --reporter=verbose 2>&1 | grep -E "✓|×|Tests |Test Files |AssertionError|Expected|Received|^\s+[-+] " | grep -v "↓"
    done
  } > "$f" 2>&1
  unset DEFECT_SQL
  # Las pruebas de auditoría reescriben sus registros: se reponen los del informe anterior y el 20 sin mutar.
  git restore docs/evidence/f1-audit-20261214-p5/
  cp "$KEEP" "$OUT/20-accept-invitation-a05.txt"
  echo "== $id"; grep -E "×|Tests " "$f"
}

run M1-change_member-repeticion-escribe "guard.change_member"
run M2-update_tenant-repeticion-escribe-tenants "guard.update_tenant"
run M3-accept_invitation-repeticion-escribe "accept_invitation"
run M4a-accept_invitation-sin-usuario "accept_invitation"
run M4b-accept_invitation-sin-membresia "accept_invitation"
run M4c-accept_invitation-sin-comercio "accept_invitation"
