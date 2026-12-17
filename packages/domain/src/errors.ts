/** Clases de error de ENT-006 §3.4 (D45) y §9.4 (D79). */
export type ErrorCategory =
  | "validation_error"
  | "authentication_error"
  | "authorization_error"
  | "not_found"
  | "state_conflict"
  | "concurrency_conflict"
  | "duplicate_operation"
  | "external_dependency_error"
  | "internal_error";

/**
 * Error previsto. `code` y `message` llegan al cliente: no incluir SQL, secretos ni datos personales.
 * La causa interna va en `cause`, que nunca se expone.
 */
export class DomainError extends Error {
  override readonly name = "DomainError";
  readonly category: ErrorCategory;
  readonly code: string;

  constructor(category: ErrorCategory, code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.category = category;
    this.code = code;
  }
}
