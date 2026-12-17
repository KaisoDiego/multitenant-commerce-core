export interface ErrorDescription {
  name: string;
  code?: string;
  stack?: string;
  causes?: ErrorDescription[];
}

/**
 * Resume un error para los registros. Copia solo campos conocidos: los errores de PostgreSQL
 * llevan valores de las filas en `detail`, `where` y, a veces, en el propio mensaje.
 * Por eso el mensaje no se registra y la traza conserva solo las líneas de ubicación.
 */
export function describeError(error: unknown, depth = 3): ErrorDescription {
  if (!(error instanceof Error)) return { name: "NonError" };
  const code: unknown = "code" in error ? error.code : undefined;
  const nested: unknown[] = error instanceof AggregateError ? error.errors : error.cause === undefined ? [] : [error.cause];
  const causes = depth > 0 ? nested.map((e) => describeError(e, depth - 1)) : [];
  const frames = error.stack?.split("\n").filter((line) => /^\s+at /.test(line)).join("\n");
  return {
    name: error.name,
    ...(typeof code === "string" ? { code } : {}),
    ...(frames ? { stack: frames } : {}),
    ...(causes.length > 0 ? { causes } : {}),
  };
}
