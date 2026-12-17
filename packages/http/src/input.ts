import type { z } from "zod";

/** Entrada del cliente que no cumple el contrato. Guarda campos y motivos, no los valores recibidos. */
export class InvalidInputError extends Error {
  override readonly name = "InvalidInputError";
  readonly details: { path: string; issue: string }[];

  constructor(error: z.core.$ZodError) {
    super("La solicitud no cumple el contrato.");
    this.details = error.issues.map((i) => ({ path: i.path.map(String).join("."), issue: i.code }));
  }
}

/** Valida la entrada de una ruta. Los fallos se traducen a `validation_error`. */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw new InvalidInputError(r.error);
  return r.data;
}
