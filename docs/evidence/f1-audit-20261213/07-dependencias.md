# Punto 15 — Dependencias, sin red (§4.4)

**Limitación declarada:** inspección local, sin consultar el registro de npm y sin `pnpm audit` (decisión 6). No equivale a una auditoría actualizada de vulnerabilidades.

Comandos (Git Bash, Node 26.15.0, pnpm 12.29.0), sobre `15c15ac` (código = `3993a60`):

| Comprobación | Comando | Resultado |
|---|---|---|
| Instalación exacta y sin red | `pnpm install --frozen-lockfile --offline` | exit 0; 127 paquetes reutilizados, 0 descargados; «Lockfile passes supply-chain policies» (02-install.txt) |
| Versiones exactas en todos los `package.json` | `grep -rhoE '"[~^][0-9][^"]*"' --include=package.json apps packages db package.json` | Ninguna con `^` ni `~` |
| Resoluciones | `grep -cE "resolution: \{integrity: sha512" pnpm-lock.yaml`; `grep -nE "tarball:\|resolution: \{(directory\|repo\|type)" pnpm-lock.yaml` | 212 resoluciones con integridad sha512; ninguna de git, URL ni directorio |
| Política de antigüedad | `pnpm-workspace.yaml` | `minimumReleaseAge: 1440`, `minimumReleaseAgeStrict: true`, `engineStrict: true`; sin `.npmrc` |
| Scripts de instalación | `node_modules/.modules.yaml`; recorrido de `node_modules/.pnpm/*/node_modules/*/package.json` buscando `preinstall`/`install`/`postinstall` y `binding.gyp` | `"allowBuilds": {}`: ninguno permitido; ningún paquete instalado declara scripts de instalación; `requiresBuild: true` no aparece en el lockfile |
| Avisos de obsolescencia | `grep -n "deprecated:" pnpm-lock.yaml` | Ninguno |
| Avisos de seguridad locales | — | No hay base de avisos disponible sin red. **No se pudo comprobar** si alguna versión fijada tiene vulnerabilidades conocidas |

## Dependencias directas y su uso

| Paquete | Dependencias externas (versión) | Uso en `src` (archivos que importan) |
|---|---|---|
| apps/api | fastify 5.12.8, zod 4.6.7 | 5, 2 |
| apps/platform | fastify 5.12.8, zod 4.6.7 | 4, 1 |
| apps/worker | pino 10.4.0, zod 4.6.7 | 2, 1 |
| packages/auth | better-auth 1.7.30, kysely 0.29.9, zod 4.6.7 | 3, 6, 1 |
| packages/contracts | zod 4.6.7 | 8 |
| packages/db | kysely 0.29.9, pg 8.23.1 (+@types/pg dev) | 12, 2 |
| packages/http | fastify 5.12.8, zod 4.6.7 | 5, 2 |
| db | kysely 0.29.9, pg 8.23.1 | 3, 8 |
| raíz (dev) | @types/node 26.6.12, oxlint 1.97.0, oxlint-tsgolint 7.0.2009, typescript 7.0.2, vite 8.4.2, vitest 5.1.2, zod 4.6.7 | herramientas |

Todas las dependencias externas declaradas se usan. Los imports externos de `src` (`better-auth`, `fastify`, `kysely`, `pg`, `pino`, `zod` y módulos `node:`) están todos declarados.

## Estado

`PASS` para lo que §4.4 pide hacer sin red, con la limitación declarada: no se sabe si las versiones fijadas tienen vulnerabilidades publicadas. La revisión con red queda para antes de producción.
