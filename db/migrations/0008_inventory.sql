-- Inventario y registros de cambios (diseño F1-B8, §3). Como en los bloques 6 y 7, `saas_app` solo lee y
-- las escrituras pasan por las funciones de `guard`. PostgreSQL impide por sí solo lo que no debe existir y
-- exige un registro coherente por cada cambio, aunque `guard` tuviera un error. No protege frente a quien
-- administre PostgreSQL, que puede desactivar disparadores: lo detectan la lista cerrada del catálogo y la
-- reconciliación (§5.5).
--
-- Códigos: GD007, transición no permitida (escala fija); GD012, registro inalterable, como la auditoría;
-- IN001, regla de trazabilidad o de DB-04 incumplida. IN001 no es de la clase 23 a propósito: no lo traduce el
-- bloque de errores de `guard` y llega como error interno (§5), porque solo puede venir de un error de `guard`
-- o de una escritura directa.
--
-- Los disparadores son SECURITY INVOKER, de saas_owner, con search_path fijo y sin variables de sesión
-- (§3.2.2): con saas_guard ven todo por guard_access; con otro rol que no vea las filas, fallan cerrados.

-- ───────────────────────────── Escala fija del elemento (§3.3, opción C) ─────────────────────────────
-- Para las foráneas de escala del inventario.
ALTER TABLE app.products         ADD CONSTRAINT products_id_scale_key         UNIQUE (tenant_id, id, quantity_scale);
ALTER TABLE app.product_variants ADD CONSTRAINT product_variants_id_scale_key UNIQUE (tenant_id, id, quantity_scale);

CREATE FUNCTION app.reject_scale_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'quantity scale cannot change' USING ERRCODE = 'GD007';
END $$;
CREATE TRIGGER products_scale_fixed BEFORE UPDATE ON app.products FOR EACH ROW
  WHEN (OLD.quantity_scale IS DISTINCT FROM NEW.quantity_scale) EXECUTE FUNCTION app.reject_scale_change();
CREATE TRIGGER product_variants_scale_fixed BEFORE UPDATE ON app.product_variants FOR EACH ROW
  WHEN (OLD.quantity_scale IS DISTINCT FROM NEW.quantity_scale) EXECUTE FUNCTION app.reject_scale_change();

-- ───────────────────────────────── Inventario (§3.1) ─────────────────────────────────
CREATE TABLE app.inventory (
  tenant_id         uuid          NOT NULL,
  id                uuid          NOT NULL DEFAULT gen_random_uuid(),
  product_id        uuid,
  product_mode      text          CHECK (product_mode = 'direct'),
  variant_id        uuid,
  quantity_scale    smallint      NOT NULL,
  tracking_mode     text          NOT NULL DEFAULT 'simple' CHECK (tracking_mode IN ('simple', 'quantified')),
  is_available      boolean,
  quantity_on_hand  numeric(12,3),
  quantity_reserved numeric(12,3),
  version           integer       NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at        timestamptz   NOT NULL DEFAULT now(),
  updated_at        timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, product_id),
  UNIQUE (tenant_id, variant_id),
  -- Exactamente un elemento, con todas sus columnas: así sus foráneas siempre se comprueban enteras.
  CONSTRAINT inventory_one_item CHECK (
    (product_id IS NOT NULL AND product_mode IS NOT NULL AND variant_id IS NULL)
    OR (product_id IS NULL AND product_mode IS NULL AND variant_id IS NOT NULL)),
  -- Simple: solo disponibilidad. Cuantificado: solo cantidades (ENT-005 §4.2).
  CONSTRAINT inventory_mode_shape CHECK (CASE tracking_mode
    WHEN 'simple' THEN is_available IS NOT NULL AND quantity_on_hand IS NULL AND quantity_reserved IS NULL
    ELSE is_available IS NULL AND quantity_on_hand IS NOT NULL AND quantity_reserved IS NOT NULL END),
  CONSTRAINT inventory_quantities CHECK (quantity_on_hand >= 0 AND quantity_reserved >= 0 AND quantity_reserved <= quantity_on_hand),
  -- Fase 2 lo retira por migración al crear las reservas (decisión 1).
  CONSTRAINT inventory_no_reservations CHECK (quantity_reserved IS NULL OR quantity_reserved = 0),
  CONSTRAINT inventory_scale_decimals CHECK (
    quantity_on_hand = trunc(quantity_on_hand, quantity_scale) AND quantity_reserved = trunc(quantity_reserved, quantity_scale)),
  -- Solo un producto directo del mismo comercio, y con su escala (§3.3).
  CONSTRAINT inventory_product_fkey       FOREIGN KEY (tenant_id, product_id, product_mode)   REFERENCES app.products (tenant_id, id, sale_mode),
  CONSTRAINT inventory_product_scale_fkey FOREIGN KEY (tenant_id, product_id, quantity_scale) REFERENCES app.products (tenant_id, id, quantity_scale),
  CONSTRAINT inventory_variant_fkey       FOREIGN KEY (tenant_id, variant_id)                 REFERENCES app.product_variants (tenant_id, id),
  CONSTRAINT inventory_variant_scale_fkey FOREIGN KEY (tenant_id, variant_id, quantity_scale) REFERENCES app.product_variants (tenant_id, id, quantity_scale)
);

-- ───────────────────────────── Registros de cambios (§3.2) ─────────────────────────────
CREATE TABLE app.inventory_movements (
  tenant_id         uuid          NOT NULL,
  id                uuid          NOT NULL DEFAULT gen_random_uuid(),
  inventory_id      uuid          NOT NULL,
  -- Versión del inventario después del cambio. La 1 es el alta, sin registro.
  inventory_version integer       NOT NULL CHECK (inventory_version >= 2),
  kind              text          NOT NULL CHECK (kind IN ('adjustment', 'count', 'tracking_started', 'tracking_stopped')),
  quantity_before   numeric(12,3),
  difference        numeric(12,3),
  quantity_after    numeric(12,3),
  available_after   boolean,
  reason            text          CHECK (reason IN ('restock', 'shrinkage', 'return', 'correction', 'other')),
  origin_type       text          NOT NULL DEFAULT 'manual',
  origin_id         uuid,
  actor_type        text          NOT NULL DEFAULT 'member',
  actor_id          uuid          NOT NULL,
  client_key        text          CHECK (client_key ~ '^[A-Za-z0-9_-]{8,128}$'),
  request_hash      bytea         CHECK (octet_length(request_hash) = 32),
  operation_id      uuid          NOT NULL,
  request_id        uuid          NOT NULL,
  created_at        timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, inventory_id, inventory_version),
  UNIQUE (tenant_id, actor_id, client_key),
  -- Fase 1: solo cambios manuales de un miembro. Fase 2 lo amplía por migración para el pedido.
  CONSTRAINT inventory_movements_origin CHECK (origin_type = 'manual' AND origin_id IS NULL),
  CONSTRAINT inventory_movements_actor  CHECK (actor_type = 'member'),
  -- Forma de cada tipo (§3.2.1). Cada columna se exige no nula antes de compararla: un CHECK nulo pasaría.
  CONSTRAINT inventory_movements_adjustment CHECK (kind <> 'adjustment' OR (
    quantity_before IS NOT NULL AND difference IS NOT NULL AND quantity_after IS NOT NULL
    AND quantity_before >= 0 AND difference <> 0 AND quantity_after >= 0 AND quantity_after = quantity_before + difference
    AND available_after IS NULL AND reason IS NOT NULL AND client_key IS NOT NULL AND request_hash IS NOT NULL)),
  CONSTRAINT inventory_movements_count CHECK (kind <> 'count' OR (
    quantity_before IS NOT NULL AND difference IS NOT NULL AND quantity_after IS NOT NULL
    AND quantity_before >= 0 AND quantity_after >= 0 AND quantity_after = quantity_before + difference
    AND available_after IS NULL AND reason IS NULL AND client_key IS NOT NULL AND request_hash IS NOT NULL)),
  CONSTRAINT inventory_movements_tracking_started CHECK (kind <> 'tracking_started' OR (
    quantity_before IS NULL AND difference IS NULL AND quantity_after IS NOT NULL AND quantity_after >= 0
    AND available_after IS NULL AND reason IS NULL AND client_key IS NULL AND request_hash IS NULL)),
  CONSTRAINT inventory_movements_tracking_stopped CHECK (kind <> 'tracking_stopped' OR (
    quantity_before IS NOT NULL AND quantity_before >= 0 AND difference IS NULL AND quantity_after IS NULL
    AND available_after IS NOT NULL AND reason IS NULL AND client_key IS NULL AND request_hash IS NULL)),
  CONSTRAINT inventory_movements_inventory_fkey FOREIGN KEY (tenant_id, inventory_id) REFERENCES app.inventory (tenant_id, id)
);
CREATE INDEX inventory_movements_recent_idx ON app.inventory_movements (tenant_id, created_at DESC, id DESC);

-- Disponibilidad de un inventario simple (§3.2.4). No son movimientos físicos.
CREATE TABLE app.inventory_availability_changes (
  tenant_id         uuid        NOT NULL,
  id                uuid        NOT NULL DEFAULT gen_random_uuid(),
  inventory_id      uuid        NOT NULL,
  inventory_version integer     NOT NULL CHECK (inventory_version >= 2),
  available_before  boolean     NOT NULL,
  available_after   boolean     NOT NULL,
  actor_type        text        NOT NULL DEFAULT 'member',
  actor_id          uuid        NOT NULL,
  operation_id      uuid        NOT NULL,
  request_id        uuid        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, inventory_id, inventory_version),
  -- El mismo valor no se registra.
  CONSTRAINT inventory_availability_changes_differ CHECK (available_before <> available_after),
  CONSTRAINT inventory_availability_changes_actor  CHECK (actor_type = 'member'),
  CONSTRAINT inventory_availability_changes_inventory_fkey FOREIGN KEY (tenant_id, inventory_id) REFERENCES app.inventory (tenant_id, id)
);

-- ───────────────────────────── Disparadores (§3.2.2 y §3.4) ─────────────────────────────
-- Inalterables, como la auditoría. Por instrucción actúa aunque quien lo intente no vea filas.
CREATE FUNCTION app.reject_record_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'inventory records cannot be changed' USING ERRCODE = 'GD012';
END $$;
CREATE TRIGGER inventory_movements_rows       BEFORE UPDATE OR DELETE             ON app.inventory_movements FOR EACH ROW       EXECUTE FUNCTION app.reject_record_change();
CREATE TRIGGER inventory_movements_statements BEFORE UPDATE OR DELETE OR TRUNCATE ON app.inventory_movements FOR EACH STATEMENT EXECUTE FUNCTION app.reject_record_change();
CREATE TRIGGER inventory_availability_changes_rows       BEFORE UPDATE OR DELETE             ON app.inventory_availability_changes FOR EACH ROW       EXECUTE FUNCTION app.reject_record_change();
CREATE TRIGGER inventory_availability_changes_statements BEFORE UPDATE OR DELETE OR TRUNCATE ON app.inventory_availability_changes FOR EACH STATEMENT EXECUTE FUNCTION app.reject_record_change();

-- Un inventario no se borra (DB-04).
CREATE FUNCTION app.reject_inventory_removal() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'inventory cannot be removed' USING ERRCODE = 'IN001';
END $$;
CREATE TRIGGER inventory_no_removal_rows       BEFORE DELETE   ON app.inventory FOR EACH ROW       EXECUTE FUNCTION app.reject_inventory_removal();
CREATE TRIGGER inventory_no_removal_statements BEFORE TRUNCATE ON app.inventory FOR EACH STATEMENT EXECUTE FUNCTION app.reject_inventory_removal();

-- D1. Se nace simple, en la versión 1 y sin cantidades: lo cuantificado solo se alcanza con un cambio registrado.
CREATE FUNCTION app.inventory_insert_rules() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.tracking_mode IS DISTINCT FROM 'simple' OR NEW.version IS DISTINCT FROM 1
     OR NEW.quantity_on_hand IS NOT NULL OR NEW.quantity_reserved IS NOT NULL THEN
    RAISE EXCEPTION 'inventory must start simple, at version 1 and without quantities' USING ERRCODE = 'IN001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_insert_rules BEFORE INSERT ON app.inventory FOR EACH ROW EXECUTE FUNCTION app.inventory_insert_rules();

-- D2. Identidad y escala fijas; cada cambio de estado sube la versión exactamente en 1, y solo entonces.
CREATE FUNCTION app.inventory_update_rules() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.id IS DISTINCT FROM OLD.id OR NEW.product_id IS DISTINCT FROM OLD.product_id
     OR NEW.product_mode IS DISTINCT FROM OLD.product_mode OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.quantity_scale IS DISTINCT FROM OLD.quantity_scale THEN
    RAISE EXCEPTION 'inventory identity and scale cannot change' USING ERRCODE = 'IN001';
  END IF;
  IF (NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode OR NEW.is_available IS DISTINCT FROM OLD.is_available
      OR NEW.quantity_on_hand IS DISTINCT FROM OLD.quantity_on_hand OR NEW.quantity_reserved IS DISTINCT FROM OLD.quantity_reserved
      OR NEW.version IS DISTINCT FROM OLD.version)
     AND NEW.version IS DISTINCT FROM OLD.version + 1 THEN
    RAISE EXCEPTION 'inventory version must increase by one with each change' USING ERRCODE = 'IN001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_update_rules BEFORE UPDATE ON app.inventory FOR EACH ROW EXECUTE FUNCTION app.inventory_update_rules();

-- D3. Al confirmar, la versión nueva tiene un registro, en la tabla que corresponde a la transición, coherente
-- con el estado anterior y el nuevo; y ninguno en la otra tabla.
CREATE FUNCTION app.require_inventory_record() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_movements integer;
  v_changes   integer;
  v_ok        boolean;
BEGIN
  SELECT count(*) INTO v_movements FROM app.inventory_movements m
   WHERE m.tenant_id = NEW.tenant_id AND m.inventory_id = NEW.id AND m.inventory_version = NEW.version;
  SELECT count(*) INTO v_changes FROM app.inventory_availability_changes c
   WHERE c.tenant_id = NEW.tenant_id AND c.inventory_id = NEW.id AND c.inventory_version = NEW.version;

  IF OLD.tracking_mode = 'simple' AND NEW.tracking_mode = 'simple' THEN
    SELECT v_movements = 0 AND v_changes = 1 AND c.available_before IS NOT DISTINCT FROM OLD.is_available
           AND c.available_after IS NOT DISTINCT FROM NEW.is_available
      INTO v_ok FROM app.inventory_availability_changes c
     WHERE c.tenant_id = NEW.tenant_id AND c.inventory_id = NEW.id AND c.inventory_version = NEW.version;
  ELSE
    SELECT v_changes = 0 AND v_movements = 1 AND CASE
             WHEN OLD.tracking_mode = 'quantified' AND NEW.tracking_mode = 'quantified' THEN
               m.kind IN ('adjustment', 'count') AND m.quantity_before IS NOT DISTINCT FROM OLD.quantity_on_hand
               AND m.quantity_after IS NOT DISTINCT FROM NEW.quantity_on_hand
             WHEN NEW.tracking_mode = 'quantified' THEN
               m.kind = 'tracking_started' AND m.quantity_after IS NOT DISTINCT FROM NEW.quantity_on_hand
             ELSE
               m.kind = 'tracking_stopped' AND m.quantity_before IS NOT DISTINCT FROM OLD.quantity_on_hand
               AND m.available_after IS NOT DISTINCT FROM NEW.is_available
           END
      INTO v_ok FROM app.inventory_movements m
     WHERE m.tenant_id = NEW.tenant_id AND m.inventory_id = NEW.id AND m.inventory_version = NEW.version;
  END IF;
  IF v_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'inventory version % has no consistent record', NEW.version USING ERRCODE = 'IN001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER require_inventory_record AFTER UPDATE ON app.inventory DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.version IS DISTINCT FROM NEW.version) EXECUTE FUNCTION app.require_inventory_record();

-- D4. Al confirmar, ningún registro sin cambio: el inventario llegó a su versión, y la otra tabla no tiene
-- uno de la misma. Bloquea el inventario para que dos transacciones no registren a la vez la misma versión,
-- una en cada tabla.
CREATE FUNCTION app.require_record_applied() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_version integer;
  v_other   boolean;
BEGIN
  SELECT i.version INTO v_version FROM app.inventory i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.inventory_id FOR NO KEY UPDATE;
  IF TG_TABLE_NAME = 'inventory_movements' THEN
    SELECT EXISTS (SELECT FROM app.inventory_availability_changes c
                    WHERE c.tenant_id = NEW.tenant_id AND c.inventory_id = NEW.inventory_id AND c.inventory_version = NEW.inventory_version) INTO v_other;
  ELSE
    SELECT EXISTS (SELECT FROM app.inventory_movements m
                    WHERE m.tenant_id = NEW.tenant_id AND m.inventory_id = NEW.inventory_id AND m.inventory_version = NEW.inventory_version) INTO v_other;
  END IF;
  IF v_version IS NULL OR v_version < NEW.inventory_version OR v_other THEN
    RAISE EXCEPTION 'inventory record of version % does not match a change', NEW.inventory_version USING ERRCODE = 'IN001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER require_record_applied AFTER INSERT ON app.inventory_movements DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.require_record_applied();
CREATE CONSTRAINT TRIGGER require_record_applied AFTER INSERT ON app.inventory_availability_changes DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.require_record_applied();

-- Todo elemento vendible tiene inventario al confirmar (DB-04, §3.4).
CREATE FUNCTION app.require_inventory() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_found boolean;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    SELECT EXISTS (SELECT FROM app.inventory i WHERE i.tenant_id = NEW.tenant_id AND i.product_id = NEW.id) INTO v_found;
  ELSE
    SELECT EXISTS (SELECT FROM app.inventory i WHERE i.tenant_id = NEW.tenant_id AND i.variant_id = NEW.id) INTO v_found;
  END IF;
  IF NOT v_found THEN
    RAISE EXCEPTION 'sellable item without inventory' USING ERRCODE = 'IN001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER require_inventory AFTER INSERT ON app.products DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.sale_mode = 'direct') EXECUTE FUNCTION app.require_inventory();
CREATE CONSTRAINT TRIGGER require_inventory AFTER INSERT ON app.product_variants DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.require_inventory();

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
  'variant.created', 'variant.updated', 'variant.state_changed',
  'inventory.adjusted', 'inventory.tracking_changed', 'inventory.availability_changed'));
ALTER TABLE app.audit_logs DROP CONSTRAINT audit_logs_object_type_check, ADD CONSTRAINT audit_logs_object_type_check CHECK (object_type IN (
  'audit_chain', 'tenant', 'membership', 'invitation', 'user', 'support_grant', 'support_access', 'category', 'product', 'variant', 'inventory'));

-- ───────────────────────────────── RLS y permisos (§3.4) ─────────────────────────────────
ALTER TABLE app.inventory                      ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.inventory_movements            ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.inventory_availability_changes ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON app.inventory                      FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());
CREATE POLICY tenant_isolation ON app.inventory_movements            FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());
CREATE POLICY tenant_isolation ON app.inventory_availability_changes FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());

-- Solo para las funciones de guard. El alcance lo limitan los permisos por columna.
CREATE POLICY guard_access ON app.inventory                      FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.inventory_movements            FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.inventory_availability_changes FOR ALL TO saas_guard USING (true) WITH CHECK (true);

GRANT SELECT ON app.inventory, app.inventory_movements, app.inventory_availability_changes TO saas_app;

-- Nadie recibe UPDATE de la identidad ni de la escala del inventario, ni DELETE o TRUNCATE de estas tablas.
GRANT SELECT, INSERT (tenant_id, id, product_id, product_mode, variant_id, quantity_scale, is_available),
      UPDATE (tracking_mode, is_available, quantity_on_hand, quantity_reserved, version, updated_at) ON app.inventory TO saas_guard;
GRANT SELECT, INSERT (tenant_id, id, inventory_id, inventory_version, kind, quantity_before, difference, quantity_after, available_after, reason,
      origin_type, origin_id, actor_type, actor_id, client_key, request_hash, operation_id, request_id) ON app.inventory_movements TO saas_guard;
GRANT SELECT, INSERT (tenant_id, id, inventory_id, inventory_version, available_before, available_after, actor_type, actor_id, operation_id, request_id)
      ON app.inventory_availability_changes TO saas_guard;

-- La escala del elemento queda fija (decisión 14).
REVOKE UPDATE (quantity_scale) ON app.products, app.product_variants FROM saas_guard;
