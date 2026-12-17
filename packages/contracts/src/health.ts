import { z } from "zod";

export const HealthResponseSchema = z.strictObject({ status: z.enum(["alive", "ready"]) });
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
