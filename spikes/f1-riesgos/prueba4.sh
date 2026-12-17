#!/usr/bin/env bash
# Prueba 4: TypeScript 7 y herramientas en Node 26. Los errores a proposito viven en archivos temporales.
cd "$(dirname "$0")"; source env.sh; export NO_COLOR=1; F=0
ok() { if [ "$1" = "$2" ]; then echo "PASA  $3"; else echo "FALLA $3 (codigo $1, esperado $2)"; F=1; fi; }
trap 'rm -f src/zz-*.ts' EXIT
echo "node $(node -v) | pnpm $(pnpm -v) | $(pnpm exec tsc --version) | oxlint $(pnpm exec oxlint --version)"
pnpm -s typecheck; ok $? 0 "4.1 tipos en modo estricto con Fastify, Zod, Kysely, pg-boss y Better Auth"
rm -rf dist; pnpm -s build; ok $? 0 "4.2 build"
node dist/servidor.js; ok $? 0 "4.2 el JavaScript generado arranca: 200 valido, 400 invalido"
pnpm -s exec vitest --version; ok $? 0 "4.3 ejecutor de pruebas (ver registro de la suite)"
pnpm -s lint; ok $? 0 "4.4 lint con reglas de tipos sobre el codigo real"
printf 'async function tarea(): Promise<number> { return Promise.resolve(1); }\nexport function usar(): void { tarea(); }\n' > src/zz-lint.ts
pnpm -s typecheck; ok $? 0 "4.4 el error de lint no es un error de tipos"
S=$(pnpm -s lint 2>&1); C=$?; echo "$S" | head -12; ok $C 1 "4.4 detecta la promesa sin esperar"
echo "$S" | grep -q 'no-floating-promises'; ok $? 0 "4.4 con la regla basada en tipos"
rm src/zz-lint.ts
printf 'export const n: number = "texto";\n' > src/zz-tipos.ts
S=$(pnpm -s typecheck 2>&1); C=$?; echo "$S" | head -5; [ $C -ne 0 ] && echo "$S" | grep -q TS2322; ok $? 0 "4.5 inversa: el error de tipos hace fallar la comprobacion"
rm src/zz-tipos.ts; exit $F
