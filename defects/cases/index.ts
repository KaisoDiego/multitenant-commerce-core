import type { DefectCase } from "../model.ts";
import { b4 } from "./b4.ts";
import { b5 } from "./b5.ts";
import { b6a } from "./b6a.ts";
import { b6b } from "./b6b.ts";
import { b7 } from "./b7.ts";
import { b8 } from "./b8.ts";
import { b9 } from "./b9.ts";

/** Los casos de los ejecutores de los bloques 4 a 8, en su orden de origen, y los de las correcciones del bloque 9. */
export const cases: readonly DefectCase[] = [...b4, ...b5, ...b6a, ...b6b, ...b7, ...b8, ...b9];
