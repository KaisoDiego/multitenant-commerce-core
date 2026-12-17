import { randomUUID } from "node:crypto";
import { addUser, createProduct, type TestDatabase, withRolesLock } from "./database.js";

/** Tablas auxiliares de §11.1. Las crean las pruebas, nunca las migraciones. */
export const ISOLATION_TEST = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'isolation_test_resolver') THEN CREATE ROLE isolation_test_resolver NOLOGIN; END IF;
  END $$;
  CREATE SCHEMA isolation_test AUTHORIZATION saas_owner;
  SET ROLE saas_owner;

  CREATE TABLE isolation_test.parent_items (
    tenant_id uuid NOT NULL REFERENCES app.tenants (id),
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    code text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'failed')),
    queue_name text, job_id uuid, expires_at timestamptz,
    PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, code), UNIQUE (queue_name, job_id)
  );
  CREATE TABLE isolation_test.child_items (
    tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
    parent_id uuid NOT NULL, related_id uuid, note text NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, id),
    CONSTRAINT child_parent_fk FOREIGN KEY (tenant_id, parent_id) REFERENCES isolation_test.parent_items (tenant_id, id) ON DELETE CASCADE,
    CONSTRAINT child_related_fk FOREIGN KEY (tenant_id, related_id) REFERENCES isolation_test.parent_items (tenant_id, id) ON DELETE SET NULL (related_id)
  );
  ALTER TABLE isolation_test.parent_items ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
  ALTER TABLE isolation_test.child_items  ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON isolation_test.parent_items FOR ALL TO saas_app, saas_worker
    USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
  CREATE POLICY tenant_isolation ON isolation_test.child_items FOR ALL TO saas_app, saas_worker
    USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());

  GRANT USAGE ON SCHEMA isolation_test TO saas_app, saas_worker, isolation_test_resolver;
  GRANT SELECT, INSERT, DELETE, UPDATE (code, status) ON isolation_test.parent_items TO saas_app;
  GRANT SELECT, INSERT ON isolation_test.child_items TO saas_app;
  -- Worker: solo en la base de pruebas (§3.2).
  GRANT USAGE ON SCHEMA app TO saas_worker;
  GRANT EXECUTE ON FUNCTION app.current_tenant() TO saas_worker;
  GRANT SELECT, UPDATE (status) ON isolation_test.parent_items TO saas_worker;
  GRANT SELECT, INSERT ON isolation_test.child_items TO saas_worker;

  -- Simulación de enter_for_job. Su dueño solo existe aquí: saas_resolver no recibe permisos anticipados.
  GRANT USAGE ON SCHEMA app TO isolation_test_resolver;
  GRANT SELECT (id, status) ON app.tenants TO isolation_test_resolver;
  GRANT SELECT (tenant_id, queue_name, job_id, status, expires_at) ON isolation_test.parent_items TO isolation_test_resolver;
  CREATE POLICY test_lookup ON app.tenants FOR SELECT TO isolation_test_resolver USING (true);
  CREATE POLICY test_lookup ON isolation_test.parent_items FOR SELECT TO isolation_test_resolver USING (true);
  RESET ROLE;

  CREATE FUNCTION isolation_test.enter_for_job(p_queue_name text, p_job_id uuid) RETURNS TABLE (entered boolean)
    LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  DECLARE v_tenant_id uuid;
  BEGIN
    IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
      RAISE EXCEPTION 'tenant context already set' USING ERRCODE = 'TC001';
    END IF;
    SELECT p.tenant_id INTO v_tenant_id FROM isolation_test.parent_items p JOIN app.tenants t ON t.id = p.tenant_id
     WHERE p.queue_name = p_queue_name AND p.job_id = p_job_id AND p.status IN ('pending', 'in_progress')
       AND p.expires_at > now() AND t.status = 'active';
    IF NOT FOUND THEN RETURN; END IF;
    PERFORM set_config('app.tenant_id', v_tenant_id::text, true);
    RETURN QUERY SELECT true;
  END $$;
  ALTER FUNCTION isolation_test.enter_for_job(text, uuid) OWNER TO isolation_test_resolver;
  REVOKE ALL ON FUNCTION isolation_test.enter_for_job(text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION isolation_test.enter_for_job(text, uuid) TO saas_worker;
`;

export interface Tenant {
  id: string;
  slug: string;
  owner: string;
  admin: string;
  operator: string;
  /** Integración activa de WhatsApp. */
  externalId: string;
  parents: string[];
  children: string[];
}

export interface World {
  db: TestDatabase;
  a: Tenant;
  b: Tenant;
  /** Suspendido, con datos. */
  suspended: Tenant;
  /** Operador en A y en B. */
  shared: string;
}

export const PER_TENANT = 5;

async function createTenant(db: TestDatabase, slug: string, status: string, shared: string): Promise<Tenant> {
  const t: Tenant = {
    id: randomUUID(), slug: `${slug}-${randomUUID().slice(0, 8)}`, owner: randomUUID(), admin: randomUUID(), operator: randomUUID(),
    externalId: randomUUID(), parents: [], children: [],
  };
  await db.admin("insert into app.tenants (id, name, slug, status, is_public, timezone, currency) values ($1, $2, $3, $4, true, 'America/Santiago', 'CLP')",
    [t.id, slug, t.slug, status]);
  for (const [user, role] of [[t.owner, "owner"], [t.admin, "admin"], [t.operator, "operator"], [shared, "operator"]]) {
    if (user !== shared) await addUser(db, user);
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, $3, 'active')", [t.id, user, role]);
  }
  await db.admin("insert into app.integrations (tenant_id, provider, external_id, credentials_ref, status) values ($1, 'whatsapp', $2, 'ref-secreta', 'active')",
    [t.id, t.externalId]);
  for (let i = 0; i < PER_TENANT; i++) {
    const [p] = await db.admin<{ id: string }>(
      `insert into isolation_test.parent_items (tenant_id, code, queue_name, job_id, expires_at)
       values ($1, $2, 'notify', gen_random_uuid(), now() + interval '1 hour') returning id`, [t.id, `c${String(i)}`]);
    const [c] = await db.admin<{ id: string }>("insert into isolation_test.child_items (tenant_id, parent_id, related_id) values ($1, $2, $2) returning id", [t.id, p?.id]);
    t.parents.push(p?.id ?? "");
    t.children.push(c?.id ?? "");
  }
  return t;
}

export async function createWorld(): Promise<World> {
  const db = await createProduct();
  // Crea un rol de todo el servidor si falta: con otros archivos a la vez, bajo el candado de los roles.
  await withRolesLock(db, async () => db.admin(ISOLATION_TEST));
  const shared = await addUser(db);
  return {
    db, shared,
    a: await createTenant(db, "tienda-a", "active", shared),
    b: await createTenant(db, "tienda-b", "active", shared),
    suspended: await createTenant(db, "tienda-s", "suspended", shared),
  };
}
