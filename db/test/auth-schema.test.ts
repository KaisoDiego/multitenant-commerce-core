import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../src/migrator.js";
import { addUser, createEmpty, createProduct, migrationsDirectory, type TestDatabase } from "./support/database.js";

let db: TestDatabase;
beforeEach(async () => { db = await createEmpty(); });
afterEach(async () => { await db.close(); });

const run = async (to?: string) =>
  migrate({ connectionString: db.url("saas_migrator"), directory: migrationsDirectory, lockTimeoutMs: 5_000, ...(to ? { to } : {}) });

/** Base como la dejó el bloque 4: sin rol ni esquema de autenticación, y con datos. */
async function block4(): Promise<{ tenant: string; user: string }> {
  await db.admin("drop schema auth; drop schema guard");
  expect(await run("0001_tenancy")).toMatchObject({ outcome: "applied", problems: [] });
  const tenant = randomUUID();
  const user = randomUUID();
  await db.admin("insert into app.tenants (id, name, slug, status, timezone, currency) values ($1, 'x', 'x', 'suspended', 'UTC', 'CLP')", [tenant]);
  await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'owner', 'revoked')", [tenant, user]);
  await db.admin(await readFile(new URL("../admin/roles.sql", import.meta.url), "utf8")); // se puede repetir
  return { tenant, user };
}

/** Columnas, restricciones, índices y permisos: lo que debe coincidir entre una base nueva y una actualizada. */
const schemaOf = async (d: TestDatabase) => ({
  columns: await d.admin("select table_schema, table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema in ('app', 'auth') order by 1, 2, 3"),
  constraints: await d.admin("select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) def from pg_constraint where connamespace in ('app'::regnamespace, 'auth'::regnamespace) order by 1, 2"),
  indexes: await d.admin("select indexdef from pg_indexes where schemaname in ('app', 'auth') order by 1"),
  acl: await d.admin("select oid::regclass::text t, relacl::text acl from pg_class where relnamespace in ('app'::regnamespace, 'auth'::regnamespace) order by 1"),
});

describe("B5-18 base nueva y base del bloque 4", () => {
  it("con un usuario para cada membresía, ambas llegan al mismo esquema y los datos siguen", async () => {
    const { tenant, user } = await block4();
    expect(await run("0002_auth")).toMatchObject({ outcome: "applied", problems: [] });
    await addUser(db, user);
    expect(await run()).toMatchObject({ outcome: "applied", problems: [], files: [{ name: "0003_membership_user" }, { name: "0004_members_audit" }, { name: "0005_platform_support" }, { name: "0006_catalog" }, { name: "0007_tenant_currency" }, { name: "0008_inventory" }, { name: "0009_inventory_products" }, { name: "0010_inventory_variants" }, { name: "0011_inventory_record_visibility" }, { name: "0012_audit_chain_tenant_key" }, { name: "0013_audit_chain_tenant_fkey" }] });
    expect(await db.admin("select tenant_id, user_id from app.memberships")).toEqual([{ tenant_id: tenant, user_id: user }]);
    const fresh = await createProduct({ fullPath: true });
    try {
      expect(await schemaOf(db)).toEqual(await schemaOf(fresh));
    } finally {
      await fresh.close();
    }
  });

  it("una membresía sin usuario, aunque esté revocada y en un comercio suspendido, detiene la migración", async () => {
    await block4();
    expect(await run()).toMatchObject({
      outcome: "reverted", problems: [], files: [{ name: "0002_auth" }], stoppedAt: ["0003_membership_user"],
      error: { message: "memberships_user_id_fkey: 1 filas sin correspondencia en auth.users" },
    });
    expect(await db.admin("select 1 from pg_constraint where conname = 'memberships_user_id_fkey'")).toEqual([]);
  });

  it("después, ninguna membresía sin usuario, y no se puede borrar a quien tenga una", async () => {
    expect(await run()).toMatchObject({ outcome: "applied", problems: [] });
    const user = await addUser(db);
    await db.admin("insert into app.tenants (name, slug, status, timezone, currency) values ('x', 'x', 'active', 'UTC', 'CLP')");
    const add = "insert into app.memberships (tenant_id, user_id, role, status) select id, $1, 'owner', 'active' from app.tenants";
    await expect(db.admin(add, [randomUUID()])).rejects.toMatchObject({ code: "23503" });
    await db.admin(add, [user]);
    // Con el rol real: FORCE oculta la membresía a su dueño, pero la comprobación de PostgreSQL sí la ve.
    await expect(db.pool("saas_auth").query("delete from auth.users where id = $1", [user])).rejects.toMatchObject({ code: "23503" });
    expect(await db.admin("select 1 from auth.users where id = $1", [user])).toHaveLength(1);
  });
});

describe("B6-22 base nueva y base del bloque 5 con datos", () => {
  it("ambas llegan al mismo esquema; cuentas, sesiones y membresías siguen, activas y sin confirmar", async () => {
    await db.admin("drop schema guard");
    expect(await run("0003_membership_user")).toMatchObject({ outcome: "applied", problems: [] });
    const user = await addUser(db);
    await db.admin("insert into auth.accounts (user_id, account_id, provider_id, password) values ($1::uuid, $1::text, 'credential', 'huella')", [user]);
    await db.admin("insert into auth.sessions (user_id, token, expires_at, second_factor) values ($1, 'x', now() + interval '1 day', true)", [user]);
    const [tenant] = await db.admin<{ id: string }>("insert into app.tenants (name, slug, status, timezone, currency) values ('x', 'x', 'active', 'UTC', 'CLP') returning id");
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'owner', 'active')", [tenant?.id, user]);
    await db.admin(await readFile(new URL("../admin/roles.sql", import.meta.url), "utf8")); // añade saas_guard, saas_platform y el esquema
    expect(await run()).toMatchObject({ outcome: "applied", problems: [], files: [{ name: "0004_members_audit" }, { name: "0005_platform_support" }, { name: "0006_catalog" }, { name: "0007_tenant_currency" }, { name: "0008_inventory" }, { name: "0009_inventory_products" }, { name: "0010_inventory_variants" }, { name: "0011_inventory_record_visibility" }, { name: "0012_audit_chain_tenant_key" }, { name: "0013_audit_chain_tenant_fkey" }] });
    expect(await db.admin("select u.status, s.confirmed_at, s.second_factor, a.password from auth.users u join auth.sessions s on s.user_id = u.id join auth.accounts a on a.user_id = u.id"))
      .toEqual([{ status: "active", confirmed_at: null, second_factor: true, password: "huella" }]);
    expect(await db.admin("select m.version, m.role, t.version tenant from app.memberships m join app.tenants t on t.id = m.tenant_id")).toEqual([{ version: 1, role: "owner", tenant: 1 }]);
    const fresh = await createProduct({ fullPath: true });
    try {
      expect(await schemaOf(db)).toEqual(await schemaOf(fresh));
    } finally {
      await fresh.close();
    }
  });
});

describe("B6-22 base nueva y base de 6A con datos", () => {
  it("ambas llegan al mismo esquema; comercios, auditoría y sesiones siguen, y las sesiones son del panel", async () => {
    expect(await run("0004_members_audit")).toMatchObject({ outcome: "applied", problems: [] });
    const user = await addUser(db);
    await db.admin("insert into auth.sessions (user_id, token, expires_at, second_factor, confirmed_at) values ($1, 'x', now() + interval '1 day', true, now())", [user]);
    const [tenant] = await db.admin<{ id: string }>("insert into app.tenants (name, slug, status, timezone, currency) values ('x', 'x', 'active', 'UTC', 'CLP') returning id");
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'owner', 'active')", [tenant?.id, user]);
    const [chain] = await db.admin<{ id: string }>("insert into app.audit_chains (tenant_id, last_number, last_hash) values ($1, 0, sha256('x')) returning id", [tenant?.id]);
    await db.admin(await readFile(new URL("../admin/roles.sql", import.meta.url), "utf8"));
    expect(await run()).toMatchObject({ outcome: "applied", problems: [], files: [{ name: "0005_platform_support" }, { name: "0006_catalog" }, { name: "0007_tenant_currency" }, { name: "0008_inventory" }, { name: "0009_inventory_products" }, { name: "0010_inventory_variants" }, { name: "0011_inventory_record_visibility" }, { name: "0012_audit_chain_tenant_key" }, { name: "0013_audit_chain_tenant_fkey" }] });
    expect(await db.admin("select surface, second_factor, confirmed_at is not null confirmed from auth.sessions")).toEqual([{ surface: "panel", second_factor: true, confirmed: true }]);
    expect(await db.admin("select tenant_id, user_id from app.memberships")).toEqual([{ tenant_id: tenant?.id, user_id: user }]);
    expect(await db.admin("select id from app.audit_chains")).toEqual([chain]);
    expect(await db.admin("select 1 from app.platform_admins")).toEqual([]); // nadie recibe acceso por actualizar
    const fresh = await createProduct({ fullPath: true });
    try {
      expect(await schemaOf(db)).toEqual(await schemaOf(fresh));
    } finally {
      await fresh.close();
    }
  });
});
