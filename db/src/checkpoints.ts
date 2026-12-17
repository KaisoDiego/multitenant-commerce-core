import { randomUUID } from "node:crypto";
import { link, mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Client } from "pg";
import { sha256 } from "./migration-files.js";

/**
 * Destino fuera de PostgreSQL. Debe permitir crear, pero no sobrescribir ni borrar (F1-B6, §6.4).
 * Elegir el servicio real es una decisión pendiente que bloquea producción.
 */
export interface CheckpointStore {
  list(): Promise<number[]>;
  read(number: number): Promise<string | undefined>;
  /** No sobrescribe. Que termine bien no prueba nada: se confirma leyéndolo de vuelta. */
  create(number: number, content: string): Promise<void>;
}

const hasCode = (error: unknown, code: string) => error instanceof Error && "code" in error && error.code === code;

/** Simulación local: una carpeta. No protege de quien controle el equipo. */
export function folderStore(directory: string): CheckpointStore {
  const file = (n: number) => join(directory, `${String(n).padStart(10, "0")}.json`);
  return {
    async list() {
      const names = await readdir(directory).catch((error: unknown) => {
        if (hasCode(error, "ENOENT")) return [];
        throw error;
      });
      return names.flatMap((n) => (/^\d{10}\.json$/.test(n) ? [Number(n.slice(0, 10))] : [])).toSorted((a, b) => a - b);
    },
    async read(number) {
      return readFile(file(number), "utf8").catch((error: unknown) => {
        if (hasCode(error, "ENOENT")) return undefined;
        throw error;
      });
    },
    async create(number, content) {
      await mkdir(directory, { recursive: true });
      // Se escribe aparte y se enlaza: un corte no deja un archivo a medias, y el enlace falla si ya existe.
      const temporary = join(directory, `.${randomUUID()}.tmp`);
      const handle = await open(temporary, "wx");
      try {
        await handle.writeFile(content);
        await handle.sync();
      } finally {
        await handle.close();
      }
      try {
        await link(temporary, file(number));
      } catch (error) {
        if (!hasCode(error, "EEXIST")) throw error;
      } finally {
        await rm(temporary, { force: true });
      }
    },
  };
}

export type StopReason = "chain_problem" | "external_differs" | "external_missing" | "external_ahead";
export type PublishResult =
  | { status: "confirmed"; number: number }
  /** Alguien debe investigarlo. No se borra, corrige ni publica nada más (§6.3). */
  | { status: "stopped"; reason: StopReason; details: string[] };

interface Prepared {
  checkpoint_number: string | null; content: string | null; sha256: string | null;
  problem_chain: string | null; problem_number: string | null; problem: string | null;
}

const previousOf = (content: string): unknown => {
  const value: unknown = JSON.parse(content);
  return typeof value === "object" && value !== null && "previous" in value ? value.previous : undefined;
};

/**
 * Verifica, prepara, envía, lee de vuelta y confirma. Repetirlo tras un corte continúa con el mismo contenido.
 * Si el destino no responde, lanza su error: el checkpoint sigue preparado para la próxima vez.
 */
export async function publishCheckpoint(client: Pick<Client, "query">, store: CheckpointStore): Promise<PublishResult> {
  const { rows } = await client.query<Prepared>("select * from guard.prepare_checkpoint()");
  const problems = rows.filter((r) => r.problem !== null).map((r) => `${r.problem_chain ?? ""} ${r.problem_number ?? "-"} ${r.problem ?? ""}`);
  if (problems.length > 0) return { status: "stopped", reason: "chain_problem", details: problems };
  const [prepared] = rows;
  if (!prepared?.content || !prepared.sha256) throw new Error("La base no preparó ningún checkpoint");
  const { content, sha256: expected } = prepared;
  const number = Number(prepared.checkpoint_number);

  const outside = new Set(await store.list());
  const ahead = [...outside].filter((n) => n > number);
  if (ahead.length > 0) return { status: "stopped", reason: "external_ahead", details: ahead.map(String) };
  const missing = Array.from({ length: number - 1 }, (_, i) => i + 1).filter((n) => !outside.has(n));
  if (missing.length > 0) return { status: "stopped", reason: "external_missing", details: missing.map(String) };
  if (number > 1) {
    const previous = await store.read(number - 1);
    if (previous === undefined || sha256(previous) !== previousOf(content)) return { status: "stopped", reason: "external_differs", details: [String(number - 1)] };
  }

  if (!outside.has(number)) await store.create(number, content);
  const stored = await store.read(number);
  if (stored === undefined) throw new Error("El destino no devolvió el checkpoint enviado");
  if (sha256(stored) !== expected) return { status: "stopped", reason: "external_differs", details: [String(number)] };
  await client.query("select guard.confirm_checkpoint($1, $2)", [number, sha256(stored)]);
  return { status: "confirmed", number };
}
