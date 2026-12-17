-- Administradores de plataforma y acceso excepcional de soporte (diseño F1-B6, §4, §5 y §10.3).

-- Los nombra y retira solo el administrador de PostgreSQL, con `pnpm platform:admin` (§4.1).
CREATE TABLE app.platform_admins (
  user_id    uuid        PRIMARY KEY REFERENCES auth.users (id),
  status     text        NOT NULL CHECK (status IN ('active', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Solicitud y autorización. El vencimiento no cambia `status`: se comprueba con la hora en cada uso.
CREATE TABLE app.support_grants (
  tenant_id          uuid        NOT NULL REFERENCES app.tenants (id),
  id                 uuid        NOT NULL DEFAULT gen_random_uuid(),
  requested_by       uuid        NOT NULL REFERENCES app.platform_admins (user_id),
  reason             text        NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  scopes             text[]      NOT NULL CHECK (cardinality(scopes) > 0 AND scopes <@ ARRAY['settings', 'members', 'integrations', 'audit']),
  duration_minutes   integer     NOT NULL CHECK (duration_minutes BETWEEN 1 AND 240),
  status             text        NOT NULL CHECK (status IN ('requested', 'approved', 'rejected', 'closed')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  request_expires_at timestamptz NOT NULL,
  decided_by         uuid,
  decided_at         timestamptz,
  expires_at         timestamptz,
  closed_at          timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (id),
  CHECK (decided_by <> requested_by),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status NOT IN ('approved', 'rejected') OR decided_by IS NOT NULL),
  CHECK (status <> 'approved' OR expires_at IS NOT NULL),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  -- Ni siquiera las funciones pueden dar más tiempo del que se pidió.
  CHECK (expires_at IS NULL OR (decided_at IS NOT NULL AND expires_at = decided_at + make_interval(mins => duration_minutes)))
);
CREATE INDEX support_grants_requester_idx ON app.support_grants (requested_by, created_at);

-- Cada intento de lectura, confirmado antes de leer y vinculado a la transacción que leerá (§5.1).
CREATE TABLE app.support_accesses (
  tenant_id         uuid        NOT NULL,
  id                uuid        NOT NULL,
  grant_id          uuid        NOT NULL,
  scope             text        NOT NULL CHECK (scope IN ('settings', 'members', 'integrations', 'audit')),
  reader_pid        integer     NOT NULL,
  reader_started_at timestamptz NOT NULL,
  opened_at         timestamptz NOT NULL,
  -- `open` sin resultado significa que pudo haberse leído.
  status            text        NOT NULL CHECK (status IN ('open', 'completed', 'failed', 'unknown')),
  row_count         integer     CHECK (row_count >= 0),
  closed_at         timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (id),
  -- Una transacción lectora sirve para un solo intento.
  UNIQUE (reader_pid, reader_started_at),
  -- El comercio del intento y el de la autorización son el mismo.
  FOREIGN KEY (tenant_id, grant_id) REFERENCES app.support_grants (tenant_id, id),
  CHECK ((status = 'open') = (closed_at IS NULL)),
  CHECK ((status = 'completed') = (row_count IS NOT NULL))
);
CREATE INDEX support_accesses_open_idx ON app.support_accesses (opened_at) WHERE status = 'open';

ALTER TABLE app.platform_admins  ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.support_grants   ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.support_accesses ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

CREATE POLICY guard_access     ON app.platform_admins  FOR ALL    TO saas_guard    USING (true) WITH CHECK (true);
CREATE POLICY guard_access     ON app.support_grants   FOR ALL    TO saas_guard    USING (true) WITH CHECK (true);
CREATE POLICY guard_access     ON app.support_accesses FOR ALL    TO saas_guard    USING (true) WITH CHECK (true);
CREATE POLICY resolver_lookup  ON app.support_grants   FOR SELECT TO saas_resolver USING (true);
CREATE POLICY resolver_lookup  ON app.support_accesses FOR SELECT TO saas_resolver USING (true);
CREATE POLICY tenant_isolation ON app.support_grants   FOR SELECT TO saas_app      USING (tenant_id = app.current_tenant());
CREATE POLICY platform_read    ON app.platform_admins  FOR SELECT TO saas_platform USING (true);
CREATE POLICY platform_read    ON app.tenants          FOR SELECT TO saas_platform USING (true);

-- Ajuste A1. Comercio que esta transacción de soporte puede leer en ese grupo, o nulo. No mira ninguna variable de
-- sesión: lo decide access.support_tenant, a partir del intento confirmado. Esta envoltura no tiene privilegios propios;
-- existe porque una política no puede depender de una función que el instalador borra y vuelve a crear.
CREATE FUNCTION app.support_tenant(p_scope text) RETURNS uuid
  LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp
AS $$ BEGIN RETURN access.support_tenant(p_scope); END $$;

CREATE POLICY support_read ON app.tenants      FOR SELECT TO saas_support USING (id        = (SELECT app.support_tenant('settings')));
CREATE POLICY support_read ON app.memberships  FOR SELECT TO saas_support USING (tenant_id = (SELECT app.support_tenant('members')));
CREATE POLICY support_read ON app.integrations FOR SELECT TO saas_support USING (tenant_id = (SELECT app.support_tenant('integrations')));
CREATE POLICY support_read ON app.audit_logs   FOR SELECT TO saas_support USING (tenant_id = (SELECT app.support_tenant('audit')));

GRANT USAGE ON SCHEMA app TO saas_support, saas_platform;
GRANT EXECUTE ON FUNCTION app.support_tenant(text) TO saas_support;
GRANT SELECT (id, name, slug, status, is_public, timezone, currency, version, created_at, updated_at) ON app.tenants TO saas_support;
GRANT SELECT (tenant_id, id, user_id, role, status, version, created_at, updated_at) ON app.memberships  TO saas_support;
GRANT SELECT (tenant_id, id, provider, external_id, status, created_at, updated_at)  ON app.integrations TO saas_support;
GRANT SELECT (tenant_id, number, id, occurred_at, actor_type, actor_id, action, object_type, object_id, result, operation_id, request_id, reason, context)
  ON app.audit_logs TO saas_support;

-- La plataforma ve qué comercios hay, no lo que contienen (§4.2).
GRANT SELECT (id, name, slug, status, created_at, updated_at) ON app.tenants         TO saas_platform;
GRANT SELECT (user_id, status)                                ON app.platform_admins TO saas_platform;

GRANT SELECT (tenant_id, id, requested_by, reason, scopes, duration_minutes, status, created_at, request_expires_at, decided_by, decided_at, expires_at, closed_at)
  ON app.support_grants TO saas_app;

-- Lo mínimo para validar un intento: ni motivos ni decisiones (§7.4).
GRANT SELECT (id, tenant_id, requested_by, scopes, status, expires_at)                  ON app.support_grants   TO saas_resolver;
GRANT SELECT (id, grant_id, tenant_id, scope, reader_pid, reader_started_at, opened_at) ON app.support_accesses TO saas_resolver;

GRANT INSERT (id, name, slug, status, timezone, currency), UPDATE (status) ON app.tenants TO saas_guard;
GRANT SELECT (user_id, status), INSERT (user_id, status), UPDATE (status, updated_at) ON app.platform_admins TO saas_guard;
GRANT SELECT, INSERT, UPDATE (status, decided_by, decided_at, expires_at, closed_at)  ON app.support_grants   TO saas_guard;
GRANT SELECT, INSERT, UPDATE (status, row_count, closed_at)                           ON app.support_accesses TO saas_guard;

-- Una sesión vale solo en el proceso que la creó. Las que ya existían son del panel.
ALTER TABLE auth.sessions ADD COLUMN surface text NOT NULL DEFAULT 'panel' CHECK (surface IN ('panel', 'platform'));
