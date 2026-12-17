/**
 * Limpieza del ejecutor de defectos ante cualquier corte que Node pueda atender (D-KIT-081): señales, salida cerrada
 * (EPIPE, por ejemplo al cortar `pnpm defects | head`), errores no capturados y `process.exit`. Antes solo se atendía
 * SIGINT, y con la salida cerrada el proceso moría con el defecto aplicado y los contenedores en marcha.
 *
 * Un corte que no se puede atender (SIGKILL, `taskkill /F`, apagado) deja el diario de `defects/run.ts`: la corrida
 * siguiente se niega a empezar hasta `pnpm defects --restore`, y se niega también si quedan contenedores `saas-test-`.
 *
 * `cleanUp` debe ser síncrona: en el evento `exit` ya no corre nada asíncrono. Se ejecuta una sola vez.
 */
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGBREAK: 149 } as const;

export function onInterrupt(cleanUp: () => string): void {
  let done = false;
  const clean = (): string => {
    if (done) return "";
    done = true;
    try {
      return cleanUp();
    } catch (error) {
      return `la limpieza falló: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
  const stop = (reason: string, code: number): void => {
    const result = clean();
    // La salida puede estar cerrada: escribir no debe impedir salir.
    try { process.stderr.write(`\n${reason}; ${result}\n`); } catch { /* salida cerrada */ }
    process.exit(code);
  };
  for (const [signal, code] of Object.entries(SIGNALS)) process.on(signal, () => { stop(`Interrumpido (${signal})`, code); });
  process.on("uncaughtException", (error) => { stop(`Error no capturado: ${error.stack ?? error.message}`, 1); });
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => { stop("Salida cerrada", 1); });
  process.on("exit", () => { clean(); });
}
