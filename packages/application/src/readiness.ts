import { DomainError } from "@saas/domain";

/** Puerto: algo externo que debe responder para que el proceso pueda trabajar. */
export interface Dependency {
  readonly name: string;
  check(): Promise<void>;
}

/** `code` lleva el nombre de la dependencia, para que aparezca en los registros. */
class DependencyFailure extends Error {
  override readonly name = "DependencyFailure";
  readonly code: string;

  constructor(dependency: string, cause: unknown) {
    super("La dependencia no respondió correctamente.", { cause });
    this.code = dependency;
  }
}

/** Termina sin error si todas responden a tiempo; si no, lanza `external_dependency_error`. */
export async function checkReadiness(dependencies: readonly Dependency[], timeoutMs: number): Promise<void> {
  const results = await Promise.allSettled(dependencies.map(async (d) => withTimeout(d.check(), timeoutMs)));
  const failures = results.flatMap((r, i) =>
    r.status === "rejected" ? [new DependencyFailure(dependencies[i]?.name ?? "desconocida", r.reason)] : [],
  );
  if (failures.length > 0) {
    throw new DomainError("external_dependency_error", "dependency_unavailable", "El servicio no está disponible temporalmente.", {
      cause: new AggregateError(failures),
    });
  }
}

async function withTimeout(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(Object.assign(new Error("Sin respuesta a tiempo."), { code: "TIMEOUT" })); }, ms);
  });
  try {
    await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
