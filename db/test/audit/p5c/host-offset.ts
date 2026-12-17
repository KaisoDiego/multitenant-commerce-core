// Auditoría separada F1, reverificación de A-07 y A-08 (§4.2): desfase entre el reloj del equipo (Node en Windows, el de
// Better Auth) y el de la máquina virtual de Docker (el de PostgreSQL). auth.test.ts tolera 0,005 días (432 s).
// Cada 30 s lee Date.now() dentro del contenedor del vigilante con `docker exec` y lo compara con el punto medio de la
// llamada en el equipo. Termina cuando existe el archivo de parada. (En esta sesión corrió su versión JavaScript,
// idéntica salvo los tipos.)
// Uso: node db/test/audit/p5c/host-offset.ts <registro> <archivo de parada>
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";

const [log, stop] = process.argv.slice(2);
if (log === undefined || stop === undefined) throw new Error("uso: host-offset.ts <registro> <parada>");
appendFileSync(log, "# Desfase máquina virtual menos equipo: docker exec saas-audit-clock, cada 30 s; ida y vuelta = duración de la llamada\n");
let n = 0, min = Infinity, maxAbs = 0;
for (;;) {
  const a = Date.now();
  const r = spawnSync("docker", ["exec", "saas-audit-clock", "node", "-e", "process.stdout.write(String(Date.now()))"], { encoding: "utf8" });
  const b = Date.now();
  const vm = Number(r.stdout);
  if (r.status === 0 && Number.isFinite(vm)) {
    const offset = vm - (a + b) / 2;
    n++; min = Math.min(min, b - a); maxAbs = Math.max(maxAbs, Math.abs(offset));
    appendFileSync(log, `${new Date(a).toISOString()} desfase=${offset.toFixed(0)} ms ida-y-vuelta=${String(b - a)} ms\n`);
  } else {
    appendFileSync(log, `${new Date(a).toISOString()} sin lectura (estado ${String(r.status)})\n`);
  }
  if (existsSync(stop)) break;
  await new Promise((s) => { setTimeout(s, 30_000); });
}
appendFileSync(log, `resumen lecturas=${String(n)} mayor desfase absoluto=${maxAbs.toFixed(0)} ms menor ida-y-vuelta=${String(min)} ms\n`);
