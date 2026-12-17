-- Exclusión entre tablas bajo RLS (corrección de la elección 12 de §14 del diseño F1-B8).
--
-- D3 y D4 son SECURITY INVOKER y comprueban que una versión no tenga registro en la otra tabla. Una
-- comprobación de «no existe» falla abierta si quien la ejecuta no ve las filas de esa tabla: un rol que
-- pudiera escribir en una tabla de registros sin ver la otra podría duplicar una versión. Hoy ningún rol real
-- lo puede hacer: solo saas_guard, que ve todo, y saas_owner, sin política y con FORCE, tienen INSERT. Esta
-- migración lo hace independiente de los permisos: si el rol que ejecuta D3 o D4 no es saas_guard ni está
-- fuera de RLS, la comprobación falla cerrada con IN001. El resto de ambas funciones no cambia.

CREATE OR REPLACE FUNCTION app.require_inventory_record() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_movements integer;
  v_changes   integer;
  v_ok        boolean;
BEGIN
  -- Precondición: las comprobaciones de «no existe» solo valen si quien ejecuta ve todas las filas de las dos
  -- tablas de registros. Las ve saas_guard, por su política guard_access, o un rol fuera de RLS. Con otro rol,
  -- falla cerrada.
  IF current_user <> 'saas_guard'
     AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.rolname = current_user AND (r.rolsuper OR r.rolbypassrls)) THEN
    RAISE EXCEPTION 'inventory records can only be checked by a role that sees all of them' USING ERRCODE = 'IN001';
  END IF;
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

CREATE OR REPLACE FUNCTION app.require_record_applied() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_version integer;
  v_other   boolean;
BEGIN
  -- Precondición: las comprobaciones de «no existe» solo valen si quien ejecuta ve todas las filas de las dos
  -- tablas de registros. Las ve saas_guard, por su política guard_access, o un rol fuera de RLS. Con otro rol,
  -- falla cerrada.
  IF current_user <> 'saas_guard'
     AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.rolname = current_user AND (r.rolsuper OR r.rolbypassrls)) THEN
    RAISE EXCEPTION 'inventory records can only be checked by a role that sees all of them' USING ERRCODE = 'IN001';
  END IF;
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
