// Los tipos de Better Auth 1.7.30 citan este modulo de Bun, que no existe en Node.
// Se declara aqui para mantener skipLibCheck en false.
declare module "bun:sqlite" {
  export class Database {}
}
