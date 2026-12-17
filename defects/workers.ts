/**
 * Reparto de `pnpm defects --workers=N` (D-KIT-100): funciones puras, sin Docker ni Git, para poder probarlas.
 *
 * Cada trabajador tiene una familia de nombres: `<corrida>w<k>x`. Sus contenedores reutilizados se llaman
 * `saas-test-<familia>p-…` y los que arrancan las pruebas de un caso, `saas-test-<familia><hex>-…`. La `x` final
 * impide que una familia sea prefijo de otra (w1x frente a w10x), y la `p` no es un dígito hexadecimal.
 */

export const family = (run: string, worker: number): string => `${run}w${String(worker)}x`;

export const poolRunId = (familyName: string): string => `${familyName}p`;

/**
 * Contenedores de pruebas que un trabajador no debe ver tras un caso: los de su familia que no son de su grupo
 * reutilizado. Los de otros trabajadores no cuentan: siguen en marcha a la vez.
 */
export const leftovers = (names: readonly string[], familyName: string): string[] =>
  names.filter((n) => n.startsWith(`saas-test-${familyName}`) && !n.startsWith(`saas-test-${poolRunId(familyName)}-`));

/**
 * Reparte los casos en `n` grupos de duración parecida: de más largo a más corto, cada uno al grupo con menos carga.
 * Los casos sin duración conocida cuentan `unknown` segundos. Conserva el orden original dentro de cada grupo.
 */
export function partition(ids: readonly string[], seconds: ReadonlyMap<string, number>, n: number, unknown = 5): string[][] {
  if (!Number.isInteger(n) || n < 1) throw new Error(`número de trabajadores no válido: ${String(n)}`);
  const weight = (id: string) => seconds.get(id) ?? unknown;
  const groups = Array.from({ length: n }, () => ({ ids: new Set<string>(), load: 0 }));
  for (const id of [...ids].toSorted((a, b) => weight(b) - weight(a))) {
    const lightest = groups.reduce((min, g) => (g.load < min.load ? g : min));
    lightest.ids.add(id);
    lightest.load += weight(id);
  }
  return groups.map((g) => ids.filter((id) => g.ids.has(id))).filter((g) => g.length > 0);
}

/**
 * Estado global de referencia por papel del contenedor (`shared` o el archivo aislado), no por nombre: cada
 * trabajador tiene sus propios contenedores, y la referencia la fija una sola corrida base.
 */
export type ReferenceByRole = Record<string, string>;
