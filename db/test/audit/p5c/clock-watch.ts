// Auditoría separada F1, reverificación de A-07 y A-08 (§4.3): vigilante del reloj de pared de la máquina virtual de
// Docker. Corre en node:26.15.0-alpine, sin montajes y con --network none; el código se pasa con
// `node --input-type=module-typescript -e`. (En esta sesión corrió su versión JavaScript, idéntica salvo los tipos.)
// Lee Date.now() cada 5 ms y anota cada retroceso, con la deriva pared menos performance.now() desde el inicio, y un
// resumen por minuto.
const t0: number = Date.now(), p0: number = performance.now();
let last = t0, samples = 0, back = 0, max = 0;
const iso = (t: number): string => new Date(t).toISOString();
const drift = (): string => (Date.now() - t0 - (performance.now() - p0)).toFixed(1);
console.log(`inicio ${iso(t0)}`);
setInterval(() => {
  const now = Date.now();
  samples++;
  if (now < last) {
    back++; max = Math.max(max, last - now);
    console.log(`RETROCESO ${iso(last)} -> ${iso(now)} = ${String(last - now)} ms | deriva pared-monotonico=${drift()} ms`);
  }
  last = now;
}, 5);
setInterval(() => { console.log(`resumen ${iso(Date.now())} muestras=${String(samples)} retrocesos=${String(back)} mayor=${String(max)} ms deriva=${drift()} ms`); }, 60_000);
