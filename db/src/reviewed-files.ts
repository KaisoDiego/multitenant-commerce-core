import { readFile } from "node:fs/promises";
import { type FunctionsLock, parseFunctionsLock, type ReviewedSchema } from "./reviewed-functions.js";

const read = async (file: string) => readFile(new URL(`../admin/${file}`, import.meta.url), "utf8");

export const readScript = async (schema: ReviewedSchema): Promise<string> => read(`${schema}-functions.sql`);
export const readLock = async (schema: ReviewedSchema): Promise<FunctionsLock> => parseFunctionsLock(await read(`${schema}-functions.lock.json`));
export const readLocks = async (): Promise<Record<ReviewedSchema, FunctionsLock>> => ({ access: await readLock("access"), guard: await readLock("guard") });
