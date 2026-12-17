import { z } from "zod";

/** Formato uniforme de errores de ENT-006 §3.4 (D45). */
export const ErrorCategorySchema = z.enum([
  "validation_error",
  "authentication_error",
  "authorization_error",
  "not_found",
  "state_conflict",
  "concurrency_conflict",
  "duplicate_operation",
  "external_dependency_error",
  "internal_error",
]);

export const ErrorResponseSchema = z.strictObject({
  code: z.string().min(1),
  message: z.string().min(1),
  category: ErrorCategorySchema,
  details: z.array(z.strictObject({ path: z.string(), issue: z.string() })),
  request_id: z.uuid(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
