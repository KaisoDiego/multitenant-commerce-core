/**
 * `pnpm preflight`: comprobación del entorno antes de una corrida de cierre (plan de optimización, O10, D-KIT-068).
 *
 * Solo lee. No para, borra ni toca ningún contenedor, servicio ni configuración. Lo único que crea es un contenedor
 * propio y desechable (`--rm`, sin red) de la imagen de Node ya usada por el cierre en Linux, para leer la memoria y
 * el reloj de la máquina virtual de Docker. Si algo no se cumple, lo dice y termina con código 1: el cierre no debe empezar.
 *
 *   pnpm preflight [--allow-running=nombre,nombre] [--min-vm-mib=2048] [--max-time-wait=4000]
 *
 * Los umbrales son propuestas a partir de la fase P0 (registro opt-p0-20261215), no garantías.
 */
import { execFileSync } from "node:child_process";
import { freemem } from "node:os";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const IMAGE = "node:26.15.0-alpine";
const args = process.argv.slice(2);
const option = (name: string, fallback: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const allowed = new Set(option("allow-running", "").split(",").filter((x) => x !== ""));
const minVmMib = Number(option("min-vm-mib", "2048"));
const maxTimeWait = Number(option("max-time-wait", "4000"));

type Level = "OK" | "AVISO" | "FALLA";
const rows: [Level, string, string][] = [];
const add = (level: Level, check: string, detail: string) => { rows.push([level, check, detail]); };
const run = (command: string, list: string[]) => execFileSync(command, list, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const attempt = (check: string, work: () => void) => {
  try { work(); } catch (error) { add("FALLA", check, (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? ""); }
};

// Versiones exigidas por el proyecto.
attempt("Node", () => {
  const wanted = readFileSync(`${ROOT}.node-version`, "utf8").trim();
  add(process.version === `v${wanted}` ? "OK" : "FALLA", "Node", `${process.version}; exige v${wanted}`);
});
attempt("pnpm", () => {
  const wanted = z.object({ packageManager: z.string() }).parse(JSON.parse(readFileSync(`${ROOT}package.json`, "utf8"))).packageManager.replace("pnpm@", "");
  // pnpm anuncia su versión a los scripts que ejecuta; fuera de `pnpm preflight` no hay forma fiable de saberla.
  const found = /^pnpm\/(\S+)/.exec(process.env["npm_config_user_agent"] ?? "")?.[1] ?? "desconocida (ejecuta `pnpm preflight`)";
  add(found === wanted ? "OK" : "FALLA", "pnpm", `${found}; exige ${wanted}`);
});

// Árbol de trabajo: el cierre se hace sobre una copia limpia.
attempt("Git", () => {
  const status = run("git", ["status", "--porcelain", "--untracked-files=no"]);
  add(status === "" ? "OK" : "AVISO", "Git", status === "" ? `limpio en ${run("git", ["rev-parse", "--short", "HEAD"])}` : "archivos con seguimiento modificados");
});

// Docker y contenedores.
let dockerUp = false;
attempt("Docker", () => {
  const info = run("docker", ["info", "--format", "{{.NCPU}} {{.MemTotal}} {{.ServerVersion}}"]).split(" ");
  dockerUp = true;
  add("OK", "Docker", `${info[2] ?? "?"}; ${info[0] ?? "?"} CPU; ${String(Math.round(Number(info[1]) / 2 ** 20))} MiB`);
});
if (dockerUp) {
  attempt("Contenedores de prueba previos", () => {
    const names = run("docker", ["ps", "-a", "--format", "{{.Names}}"]).split("\n").filter((n) => /^saas-(test|opt|preflight)-/.test(n));
    add(names.length === 0 ? "OK" : "FALLA", "Contenedores de prueba previos", names.length === 0 ? "ninguno" : `existen: ${names.join(", ")} (otra corrida en marcha o restos)`);
  });
  attempt("Contenedores ajenos en marcha", () => {
    const running = run("docker", ["ps", "--format", "{{.Names}}"]).split("\n").filter((n) => n !== "");
    const others = running.filter((n) => !allowed.has(n));
    const accepted = running.filter((n) => allowed.has(n));
    if (others.length > 0) add("FALLA", "Contenedores ajenos en marcha", `${others.join(", ")}: compiten por CPU y memoria. Páralos tú o acéptalos con --allow-running`);
    else add(accepted.length === 0 ? "OK" : "AVISO", "Contenedores ajenos en marcha", accepted.length === 0 ? "ninguno" : `aceptados por --allow-running: ${accepted.join(", ")}`);
  });
  attempt("Máquina virtual de Docker", () => {
    // Memoria disponible de la máquina virtual y retrocesos de su reloj durante 5 s.
    const script = "const m=require('fs').readFileSync('/proc/meminfo','utf8').match(/MemAvailable:\\s+(\\d+)/)[1];let last=Date.now(),back=0,max=0;const end=last+5000;while(Date.now()<end){const n=Date.now();if(n<last){back++;max=Math.max(max,last-n)}last=n}console.log(m+' '+back+' '+max)";
    const [kib, back, max] = run("docker", ["run", "--rm", "--name", `saas-preflight-${String(process.pid)}`, "--network", "none", IMAGE, "node", "-e", script]).split(" ").map(Number);
    const mib = Math.round((kib ?? 0) / 1024);
    add(mib >= minVmMib ? "OK" : "FALLA", "Memoria disponible en la máquina virtual", `${String(mib)} MiB; mínimo ${String(minVmMib)}`);
    add(back === 0 ? "OK" : "AVISO", "Reloj de la máquina virtual", `${String(back)} retrocesos en 5 s (mayor ${String(max)} ms). Riesgo R-RELOJ aceptado: solo informa`);
  });
}
add(freemem() >= 2 * 2 ** 30 ? "OK" : "AVISO", "Memoria libre del equipo", `${String(Math.round(freemem() / 2 ** 20))} MiB`);

// Puertos locales: el fallo de la fase P0 fue su agotamiento (riesgo R8, evento 4227 de Windows).
attempt("Puertos en TIME_WAIT", () => {
  const count = process.platform === "win32"
    ? Number(run("powershell.exe", ["-NoProfile", "-Command", "(Get-NetTCPConnection -State TimeWait -ErrorAction SilentlyContinue | Measure-Object).Count"]))
    : run("ss", ["-tan", "state", "time-wait"]).split("\n").length - 1;
  add(count <= maxTimeWait ? "OK" : "FALLA", "Puertos en TIME_WAIT", `${String(count)}; máximo ${String(maxTimeWait)}. Si falla, espera unos minutos sin pruebas`);
});
if (process.platform === "win32") {
  attempt("Evento 4227 de Windows", () => {
    const events = Number(run("powershell.exe", ["-NoProfile", "-Command", "(Get-WinEvent -FilterHashtable @{LogName='System'; Id=4227; StartTime=(Get-Date).AddMinutes(-30)} -ErrorAction SilentlyContinue | Measure-Object).Count"]));
    add(events === 0 ? "OK" : "FALLA", "Evento 4227 de Windows", `${String(events)} en los últimos 30 min (agotamiento de puertos)`);
  });
}

const width = Math.max(...rows.map((r) => r[1].length));
for (const [level, check, detail] of rows) console.log(`${level.padEnd(5)}  ${check.padEnd(width)}  ${detail}`);
const failed = rows.filter((r) => r[0] === "FALLA").length;
console.log(failed === 0 ? "\nEl entorno permite empezar el cierre." : `\n${String(failed)} comprobaciones fallan: el cierre no debe empezar.`);
process.exitCode = failed === 0 ? 0 : 1;
