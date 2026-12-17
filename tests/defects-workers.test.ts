/** Reparto de `pnpm defects --workers=N` (D-KIT-100, `defects/workers.ts`): sin Docker ni Git. */
import { describe, expect, it } from "vitest";
import { family, leftovers, partition, poolRunId } from "../defects/workers.ts";

describe("defectos repartidos entre trabajadores", () => {
  it("reparte por duración: ningún grupo carga mucho más que otro, y cada caso va a un solo grupo", () => {
    const seconds = new Map([["a", 18], ["b", 11], ["c", 9], ["d", 7], ["e", 5], ["f", 4], ["g", 2], ["h", 1]]);
    const groups = partition([...seconds.keys()], seconds, 2);
    const load = groups.map((g) => g.reduce((s, id) => s + (seconds.get(id) ?? 0), 0));
    expect(groups.flat().toSorted()).toEqual([...seconds.keys()].toSorted());
    expect(Math.abs((load[0] ?? 0) - (load[1] ?? 0))).toBeLessThanOrEqual(2);
  });

  it("conserva el orden original dentro de cada grupo y cuenta 5 s para un caso sin duración conocida", () => {
    const groups = partition(["x", "y", "z", "w"], new Map([["x", 10]]), 2);
    expect(groups).toEqual([["x", "w"], ["y", "z"]]);
  });

  it("sin casos suficientes, no crea grupos vacíos; y rechaza un número de trabajadores no válido", () => {
    expect(partition(["a"], new Map(), 3)).toEqual([["a"]]);
    expect(() => partition(["a"], new Map(), 0)).toThrow("no válido");
    expect(() => partition(["a"], new Map(), 1.5)).toThrow("no válido");
  });

  it("una familia no es prefijo de otra, y su grupo reutilizado no es un contenedor sobrante", () => {
    const w1 = family("d1a2b3c", 1);
    const w10 = family("d1a2b3c", 10);
    expect(`saas-test-${w10}`.startsWith(`saas-test-${w1}`)).toBe(false);
    const names = [
      `saas-test-${poolRunId(w1)}-shared`,
      `saas-test-${w1}0f3c9a1b-shared`,
      `saas-test-${w10}0f3c9a1b-shared`,
      `saas-test-${poolRunId(w10)}-context`,
      "saas-test-pg18",
      "deploy-db-1",
    ];
    expect(leftovers(names, w1)).toEqual([`saas-test-${w1}0f3c9a1b-shared`]);
    expect(leftovers(names, w10)).toEqual([`saas-test-${w10}0f3c9a1b-shared`]);
  });
});
