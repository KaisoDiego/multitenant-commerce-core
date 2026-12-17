-- Categorías, productos y variantes (diseño F1-B7, §3). Como en el bloque 6, `saas_app` solo lee: las
-- escrituras pasan por las funciones de `guard`. PostgreSQL impide por sí solo lo que no debe existir,
-- aunque `guard` tuviera un error. No protege frente a quien administre PostgreSQL.

-- ───────────────────────────────── Monedas (§3.4) ─────────────────────────────────
-- Tabla global de referencia. Solo una migración la cambia.
CREATE TABLE app.currencies (
  code        text     PRIMARY KEY CHECK (code ~ '^[A-Z]{3}$'),
  minor_units smallint NOT NULL CHECK (minor_units BETWEEN 0 AND 4),
  UNIQUE (code, minor_units)
);
INSERT INTO app.currencies (code, minor_units) VALUES ('CLP', 0);

-- Para las foráneas de precio. La foránea de tenants.currency hacia currencies va en 0007, por el
-- procedimiento de datos: con FORCE, el dueño no vería filas al validarla (B4-23).
ALTER TABLE app.tenants ADD CONSTRAINT tenants_id_currency_key UNIQUE (id, currency);

-- Columnas que no cambian. Como app.reject_audit_change: actúa con cualquier rol que tenga permiso para
-- cambiarlas. Quien administre PostgreSQL puede desactivarlo; la lista cerrada del catálogo lo detecta.
CREATE FUNCTION app.reject_currency_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'tenant currency cannot change' USING ERRCODE = 'GD007';
END $$;
CREATE TRIGGER tenants_currency_fixed BEFORE UPDATE ON app.tenants FOR EACH ROW
  WHEN (OLD.currency IS DISTINCT FROM NEW.currency) EXECUTE FUNCTION app.reject_currency_change();

CREATE FUNCTION app.reject_sale_mode_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'sale mode cannot change' USING ERRCODE = 'GD007';
END $$;

-- ───────────────────────────────── Catálogo (§3.1) ─────────────────────────────────
-- Nombres sin espacios al borde y con uno solo entre palabras (§3.6).

CREATE TABLE app.categories (
  tenant_id     uuid        NOT NULL REFERENCES app.tenants (id),
  id            uuid        NOT NULL DEFAULT gen_random_uuid(),
  name          text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120 AND name = btrim(regexp_replace(name, '\s+', ' ', 'g'))),
  description   text        CHECK (length(description) BETWEEN 1 AND 1000),
  display_order integer     NOT NULL DEFAULT 0 CHECK (display_order BETWEEN 0 AND 100000),
  status        text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  version       integer     NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX categories_name_key ON app.categories (tenant_id, lower(name));

CREATE TABLE app.products (
  tenant_id            uuid          NOT NULL,
  id                   uuid          NOT NULL DEFAULT gen_random_uuid(),
  category_id          uuid,
  name                 text          NOT NULL CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(regexp_replace(name, '\s+', ' ', 'g'))),
  description          text          CHECK (length(description) BETWEEN 1 AND 2000),
  sale_mode            text          NOT NULL CHECK (sale_mode IN ('direct', 'variants')),
  unit                 text          CHECK (unit IN ('unit', 'kg', 'g', 'l', 'ml')),
  quantity_scale       smallint      CHECK (quantity_scale BETWEEN 0 AND 3),
  quantity_step        numeric(12,3) CHECK (quantity_step > 0 AND quantity_step = trunc(quantity_step, quantity_scale)),
  price                numeric(14,4) CHECK (price >= 0 AND price = trunc(price, currency_minor_units)),
  currency             text          NOT NULL,
  currency_minor_units smallint      NOT NULL,
  status               text          NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  is_published         boolean       NOT NULL DEFAULT false,
  version              integer       NOT NULL DEFAULT 1,
  created_at           timestamptz   NOT NULL DEFAULT now(),
  updated_at           timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  -- Para variantes y SKU: el padre debe tener la modalidad que exigen.
  UNIQUE (tenant_id, id, sale_mode),
  -- Directo: precio, unidad y reglas en el producto. Con variantes: ninguno (ENT-005 §4.2).
  CONSTRAINT products_sale_mode_fields CHECK (CASE sale_mode
    WHEN 'direct' THEN unit IS NOT NULL AND quantity_scale IS NOT NULL AND quantity_step IS NOT NULL AND price IS NOT NULL
    ELSE unit IS NULL AND quantity_scale IS NULL AND quantity_step IS NULL AND price IS NULL END),
  CONSTRAINT products_category_fkey        FOREIGN KEY (tenant_id, category_id) REFERENCES app.categories (tenant_id, id),
  -- La moneda es la del comercio, y los decimales, los de esa moneda.
  CONSTRAINT products_tenant_currency_fkey FOREIGN KEY (tenant_id, currency) REFERENCES app.tenants (id, currency),
  CONSTRAINT products_currency_fkey        FOREIGN KEY (currency, currency_minor_units) REFERENCES app.currencies (code, minor_units)
);
CREATE INDEX products_name_idx     ON app.products (tenant_id, name, id);
CREATE INDEX products_category_idx ON app.products (tenant_id, category_id) WHERE category_id IS NOT NULL;
CREATE TRIGGER products_sale_mode_fixed BEFORE UPDATE ON app.products FOR EACH ROW
  WHEN (OLD.sale_mode IS DISTINCT FROM NEW.sale_mode) EXECUTE FUNCTION app.reject_sale_mode_change();

CREATE TABLE app.product_variants (
  tenant_id            uuid          NOT NULL,
  id                   uuid          NOT NULL DEFAULT gen_random_uuid(),
  product_id           uuid          NOT NULL,
  sale_mode            text          NOT NULL DEFAULT 'variants' CHECK (sale_mode = 'variants'),
  name                 text          NOT NULL CHECK (length(name) BETWEEN 1 AND 120 AND name = btrim(regexp_replace(name, '\s+', ' ', 'g'))),
  unit                 text          NOT NULL CHECK (unit IN ('unit', 'kg', 'g', 'l', 'ml')),
  quantity_scale       smallint      NOT NULL CHECK (quantity_scale BETWEEN 0 AND 3),
  quantity_step        numeric(12,3) NOT NULL CHECK (quantity_step > 0 AND quantity_step = trunc(quantity_step, quantity_scale)),
  price                numeric(14,4) NOT NULL CHECK (price >= 0 AND price = trunc(price, currency_minor_units)),
  currency             text          NOT NULL,
  currency_minor_units smallint      NOT NULL,
  status               text          NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  version              integer       NOT NULL DEFAULT 1,
  created_at           timestamptz   NOT NULL DEFAULT now(),
  updated_at           timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT product_variants_product_fkey         FOREIGN KEY (tenant_id, product_id, sale_mode) REFERENCES app.products (tenant_id, id, sale_mode),
  CONSTRAINT product_variants_tenant_currency_fkey FOREIGN KEY (tenant_id, currency) REFERENCES app.tenants (id, currency),
  CONSTRAINT product_variants_currency_fkey        FOREIGN KEY (currency, currency_minor_units) REFERENCES app.currencies (code, minor_units)
);
CREATE UNIQUE INDEX product_variants_name_key ON app.product_variants (tenant_id, product_id, lower(name));

-- Espacio compartido de SKU entre productos directos y variantes (§3.3).
CREATE TABLE app.catalog_skus (
  tenant_id    uuid NOT NULL REFERENCES app.tenants (id),
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  sku          text NOT NULL CHECK (sku ~ '^[A-Za-z0-9._/-]{1,64}$'),
  -- Solo ASCII: upper no depende de la intercalación.
  sku_key      text NOT NULL GENERATED ALWAYS AS (upper(sku)) STORED,
  product_id   uuid,
  product_mode text CHECK (product_mode = 'direct'),
  variant_id   uuid,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, sku_key),
  UNIQUE (tenant_id, product_id),
  UNIQUE (tenant_id, variant_id),
  -- Exactamente un dueño, con todas sus columnas: así su foránea siempre se comprueba entera.
  CONSTRAINT catalog_skus_one_owner CHECK (
    (product_id IS NOT NULL AND product_mode IS NOT NULL AND variant_id IS NULL)
    OR (product_id IS NULL AND product_mode IS NULL AND variant_id IS NOT NULL)),
  CONSTRAINT catalog_skus_product_fkey FOREIGN KEY (tenant_id, product_id, product_mode) REFERENCES app.products (tenant_id, id, sale_mode),
  CONSTRAINT catalog_skus_variant_fkey FOREIGN KEY (tenant_id, variant_id) REFERENCES app.product_variants (tenant_id, id)
);

-- ───────────────────────────────── Auditoría (§6) ─────────────────────────────────
ALTER TABLE app.audit_logs DROP CONSTRAINT audit_logs_action_check, ADD CONSTRAINT audit_logs_action_check CHECK (action IN (
  'chain.created', 'tenant.chain_created', 'tenant.updated', 'member.changed',
  'invitation.created', 'invitation.revoked', 'invitation.accepted', 'access.denied',
  'user.suspended', 'user.reactivated',
  'account.created', 'account.password_changed', 'account.password_reset', 'account.second_factor_activated',
  'account.second_factor_removed', 'account.backup_codes_regenerated',
  'tenant.created', 'tenant.suspended', 'tenant.reactivated', 'platform_admin.added', 'platform_admin.removed',
  'support.requested', 'support.decided', 'support.opened', 'support.closed', 'support.grant_closed',
  'tenant.visibility_changed',
  'category.created', 'category.updated', 'category.state_changed',
  'product.created', 'product.updated', 'product.state_changed', 'product.publication_changed',
  'variant.created', 'variant.updated', 'variant.state_changed'));
ALTER TABLE app.audit_logs DROP CONSTRAINT audit_logs_object_type_check, ADD CONSTRAINT audit_logs_object_type_check CHECK (object_type IN (
  'audit_chain', 'tenant', 'membership', 'invitation', 'user', 'support_grant', 'support_access', 'category', 'product', 'variant'));

-- ───────────────────────────────── RLS y permisos ─────────────────────────────────
ALTER TABLE app.currencies       ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.categories       ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.products         ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.product_variants ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.catalog_skus     ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

CREATE POLICY reference_read ON app.currencies FOR SELECT TO saas_guard USING (true);

CREATE POLICY tenant_isolation ON app.categories       FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());
CREATE POLICY tenant_isolation ON app.products         FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());
CREATE POLICY tenant_isolation ON app.product_variants FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());
CREATE POLICY tenant_isolation ON app.catalog_skus     FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());

-- Solo para las funciones de guard. El alcance lo limitan los permisos por columna.
CREATE POLICY guard_access ON app.categories       FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.products         FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.product_variants FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.catalog_skus     FOR ALL TO saas_guard USING (true) WITH CHECK (true);

GRANT SELECT ON app.categories, app.products, app.product_variants, app.catalog_skus TO saas_app;

-- Nadie recibe UPDATE de tenant_id, id, sale_mode, currency ni currency_minor_units, ni DELETE salvo en catalog_skus.
GRANT SELECT ON app.currencies TO saas_guard;
GRANT SELECT (currency, is_public), UPDATE (is_public) ON app.tenants TO saas_guard;
GRANT SELECT, INSERT (tenant_id, id, name, description, display_order),
      UPDATE (name, description, display_order, status, version, updated_at) ON app.categories TO saas_guard;
GRANT SELECT, INSERT (tenant_id, id, category_id, name, description, sale_mode, unit, quantity_scale, quantity_step, price, currency, currency_minor_units),
      UPDATE (category_id, name, description, unit, quantity_scale, quantity_step, price, status, is_published, version, updated_at) ON app.products TO saas_guard;
GRANT SELECT, INSERT (tenant_id, id, product_id, name, unit, quantity_scale, quantity_step, price, currency, currency_minor_units),
      UPDATE (name, unit, quantity_scale, quantity_step, price, status, version, updated_at) ON app.product_variants TO saas_guard;
GRANT SELECT, INSERT (tenant_id, id, sku, product_id, product_mode, variant_id), UPDATE (sku), DELETE ON app.catalog_skus TO saas_guard;
