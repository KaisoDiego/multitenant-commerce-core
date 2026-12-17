import { createHash } from "node:crypto";
import { type Kysely, sql } from "kysely";
import type { AuthSchema } from "./schema.js";

/** Demasiados intentos. La API responde 429 con el tiempo de espera. */
export class TooManyAttempts extends Error {
  override readonly name = "TooManyAttempts";
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("Demasiados intentos. Espera antes de volver a probar.");
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

const FREE_ATTEMPTS = 5;
/** Máximo bajo a propósito: frena a quien prueba contraseñas sin dejar fuera mucho tiempo al dueño (F1-B5, §5). */
const MAX_WAIT_SECONDS = 60;
/** Sin intentos durante este tiempo, se empieza de cero. */
const FORGET = sql<string>`interval '1 hour'`;

/** El correo puede ser de alguien sin cuenta: no se guarda en claro. */
export const emailKey = (email: string): string => `password:${createHash("sha256").update(email.toLowerCase()).digest("hex")}`;

/**
 * Espera creciente por cuenta: tras 5 fallos seguidos, 1, 2, 4… hasta 60 segundos. Nunca bloquea para siempre.
 * El intento se anota ANTES de comprobarlo y en una sola instrucción: muchos a la vez no se cuelan.
 */
export class Throttle {
  readonly #db: Kysely<AuthSchema>;

  constructor(db: Kysely<AuthSchema>) { this.#db = db; }

  async begin(key: string): Promise<void> {
    const failures = sql<number>`(case when a.updated_at < now() - ${FORGET} then 1 else a.failures + 1 end)`;
    const extra = sql<number>`(${failures} - ${FREE_ATTEMPTS}::int)`;
    const { rows } = await sql`
      insert into auth.login_attempts as a (key, failures, blocked_until, updated_at) values (${key}, 1, '-infinity', now())
      on conflict (key) do update set
        failures = ${failures},
        blocked_until = case when ${extra} <= 0 then '-infinity'
          else now() + make_interval(secs => least(power(2, least(${extra} - 1, 10)), ${MAX_WAIT_SECONDS}::float8)) end,
        updated_at = now()
      where a.blocked_until <= now()
      returning 1`.execute(this.#db);
    if (rows.length > 0) return;
    const blocked = await this.#db.selectFrom("auth.login_attempts").where("key", "=", key)
      .select(sql<number>`extract(epoch from blocked_until - now())::float8`.as("wait")).executeTakeFirst();
    throw new TooManyAttempts(blocked?.wait ?? 1);
  }

  /** Tras acertar. */
  async clear(key: string): Promise<void> {
    await this.#db.deleteFrom("auth.login_attempts").where("key", "=", key).execute();
  }
}
