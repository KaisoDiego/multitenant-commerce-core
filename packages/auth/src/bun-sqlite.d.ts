/** Better Auth menciona el SQLite de Bun en sus tipos. Aquí no se usa. */
declare module "bun:sqlite" {
  export type Database = never;
}
