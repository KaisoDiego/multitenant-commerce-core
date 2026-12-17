/** Proceso que corta `tests/defects-interrupt.test.ts`: registra la limpieza, avisa y espera el corte elegido. */
import { appendFileSync } from "node:fs";
import { onInterrupt } from "../defects/interrupt.ts";

const [marker = "", mode = ""] = process.argv.slice(2);
onInterrupt(() => {
  appendFileSync(marker, "limpio\n");
  return "limpio";
});
console.log("listo");
const later = (work: () => void) => { setTimeout(work, 50); };
if (mode === "throw") later(() => { throw new Error("fallo de prueba"); });
if (mode === "reject") later(() => { void Promise.reject(new Error("rechazo de prueba")); });
if (mode === "exit") later(() => { process.exit(3); });
if (mode === "end") later(() => { clearInterval(alive); });
if (mode === "write") setInterval(() => { console.log("x".repeat(1_000)); }, 5);
const alive = setInterval(() => undefined, 1_000);
