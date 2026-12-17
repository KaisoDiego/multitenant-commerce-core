-- Tablas mínimas para demostrar el aislamiento (diseño F1-B4, §3, §5 y §11.1).

-- nullif: tras una transacción, el valor queda como '' en la conexión y no como NULL.
CREATE FUNCTION app.current_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN nullif(pg_catalog.current_setting('app.tenant_id', true), '')::uuid;

CREATE TABLE app.tenants (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text        NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  slug       text        NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 63),
  status     text        NOT NULL CHECK (status IN ('active', 'suspended')),
  -- Visibilidad en el catálogo público, separada del estado operativo.
  is_public  boolean     NOT NULL DEFAULT false,
  timezone   text        NOT NULL CHECK (length(timezone) > 0),
  currency   text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- user_id identifica a un usuario global. Su clave foránea llega con las tablas de autenticación (bloque 5).
CREATE TABLE app.memberships (
  tenant_id  uuid        NOT NULL REFERENCES app.tenants (id),
  id         uuid        NOT NULL DEFAULT gen_random_uuid(),
  user_id    uuid        NOT NULL,
  role       text        NOT NULL CHECK (role IN ('owner', 'admin', 'operator')),
  status     text        NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, user_id)
);
CREATE INDEX memberships_user_id_idx ON app.memberships (user_id);

CREATE TABLE app.integrations (
  tenant_id       uuid        NOT NULL REFERENCES app.tenants (id),
  id              uuid        NOT NULL DEFAULT gen_random_uuid(),
  provider        text        NOT NULL CHECK (length(provider) > 0),
  external_id     text        NOT NULL CHECK (length(external_id) > 0),
  -- Referencia a la credencial, nunca la credencial. Ningún rol de ejecución puede leerla.
  credentials_ref text,
  status          text        NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (provider, external_id)
);

ALTER TABLE app.tenants      ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.memberships  ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.integrations ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON app.tenants FOR ALL TO saas_app
  USING (id = app.current_tenant()) WITH CHECK (id = app.current_tenant());
CREATE POLICY tenant_isolation ON app.memberships FOR ALL TO saas_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY tenant_isolation ON app.integrations FOR ALL TO saas_app
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());

-- Solo para las funciones de entrada. El alcance lo limitan los permisos por columna.
CREATE POLICY resolver_lookup ON app.tenants      FOR SELECT TO saas_resolver USING (true);
CREATE POLICY resolver_lookup ON app.memberships  FOR SELECT TO saas_resolver USING (true);
CREATE POLICY resolver_lookup ON app.integrations FOR SELECT TO saas_resolver USING (true);

GRANT USAGE ON SCHEMA app TO saas_app, saas_resolver;
GRANT EXECUTE ON FUNCTION app.current_tenant() TO saas_app;

GRANT SELECT ON app.tenants, app.memberships TO saas_app;
GRANT SELECT (tenant_id, id, provider, external_id, status, created_at, updated_at) ON app.integrations TO saas_app;

GRANT SELECT (id, name, slug, status, is_public)                  ON app.tenants      TO saas_resolver;
GRANT SELECT (tenant_id, user_id, role, status)                   ON app.memberships  TO saas_resolver;
GRANT SELECT (tenant_id, id, provider, external_id, status)       ON app.integrations TO saas_resolver;
