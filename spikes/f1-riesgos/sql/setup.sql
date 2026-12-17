-- Esquema desechable de prueba. No es el modelo del producto ni aprueba P-019.
CREATE ROLE propietario NOLOGIN;
CREATE ROLE app LOGIN PASSWORD :'clave_app' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE auth_app LOGIN PASSWORD :'clave_app' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA tienda AUTHORIZATION propietario;
CREATE SCHEMA auth AUTHORIZATION auth_app;
CREATE SCHEMA pgboss AUTHORIZATION app;
ALTER ROLE auth_app SET search_path = auth;

SET ROLE propietario;
CREATE TABLE tienda.categoria (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  nombre text NOT NULL CHECK (length(nombre) > 0),
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE tienda.producto (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  categoria_id uuid,
  nombre text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, categoria_id) REFERENCES tienda.categoria (tenant_id, id)
);
ALTER TABLE tienda.categoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE tienda.categoria FORCE ROW LEVEL SECURITY;
ALTER TABLE tienda.producto ENABLE ROW LEVEL SECURITY;
ALTER TABLE tienda.producto FORCE ROW LEVEL SECURITY;
-- nullif: tras una transaccion, el parametro queda como '' en la conexion, no como NULL.
CREATE POLICY aislamiento ON tienda.categoria
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY aislamiento ON tienda.producto
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT USAGE ON SCHEMA tienda TO app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tienda.categoria, tienda.producto TO app;
RESET ROLE;
