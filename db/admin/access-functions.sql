-- Funciones de entrada (diseño F1-B4, §7). Las instala el administrador de PostgreSQL con
-- `db:install access`, que actúa como saas_resolver, retira todo lo anterior y compara el resultado
-- con access-functions.lock.json. Cambiar este archivo exige revisión humana.
--
-- TC001: ya había un comercio fijado. packages/db descarta la conexión al verlo.

CREATE FUNCTION access.memberships_of_user(p_user_id uuid)
  RETURNS TABLE (tenant_id uuid, name text, slug text, role text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.id, t.name, t.slug, m.role
    FROM app.memberships m
    JOIN app.tenants t ON t.id = m.tenant_id
   WHERE m.user_id = p_user_id AND m.status = 'active' AND t.status = 'active'
     AND NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_user_id AND s.status <> 'active')
   ORDER BY t.name, t.id
$$;

CREATE FUNCTION access.enter_as_member(p_user_id uuid, p_tenant_id uuid)
  RETURNS TABLE (role text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_role text;
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'tenant context already set' USING ERRCODE = 'TC001';
  END IF;
  SELECT m.role INTO v_role
    FROM app.memberships m
    JOIN app.tenants t ON t.id = m.tenant_id
   WHERE m.tenant_id = p_tenant_id AND m.user_id = p_user_id
     AND m.status = 'active' AND t.status = 'active'
     -- Suspendido en todos los comercios. Sin fila equivale a activo (diseño F1-B6, §4.3).
     AND NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_user_id AND s.status <> 'active');
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('app.tenant_id', p_tenant_id::text, true);
  RETURN QUERY SELECT v_role;
END $$;

CREATE FUNCTION access.enter_by_slug(p_slug text)
  RETURNS TABLE (tenant_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_tenant_id uuid;
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'tenant context already set' USING ERRCODE = 'TC001';
  END IF;
  SELECT t.id INTO v_tenant_id
    FROM app.tenants t
   WHERE t.slug = p_slug AND t.status = 'active' AND t.is_public;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('app.tenant_id', v_tenant_id::text, true);
  RETURN QUERY SELECT v_tenant_id;
END $$;

CREATE FUNCTION access.enter_by_integration(p_provider text, p_external_id text)
  RETURNS TABLE (tenant_id uuid, integration_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_tenant_id uuid; v_integration_id uuid;
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'tenant context already set' USING ERRCODE = 'TC001';
  END IF;
  SELECT i.tenant_id, i.id INTO v_tenant_id, v_integration_id
    FROM app.integrations i
    JOIN app.tenants t ON t.id = i.tenant_id
   WHERE i.provider = p_provider AND i.external_id = p_external_id
     AND i.status = 'active' AND t.status = 'active';
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('app.tenant_id', v_tenant_id::text, true);
  RETURN QUERY SELECT v_tenant_id, v_integration_id;
END $$;

-- Comercio que ESTA transacción puede leer como soporte en ese grupo, o nulo (diseño F1-B6, §5.1 y A1). Exige un intento
-- ya confirmado por otra conexión y vinculado a este proceso y a este inicio de transacción. La llaman las políticas de
-- saas_support en cada consulta: si la autorización se revoca o vence, la siguiente ya no ve nada.
CREATE FUNCTION access.support_tenant(p_scope text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT a.tenant_id
    FROM app.support_accesses a
    JOIN app.support_grants g ON g.tenant_id = a.tenant_id AND g.id = a.grant_id
    JOIN app.tenants t ON t.id = a.tenant_id
   WHERE a.reader_pid = pg_backend_pid() AND a.reader_started_at = transaction_timestamp()
     AND a.opened_at > clock_timestamp() - interval '30 seconds'
     AND a.scope = p_scope AND a.scope = ANY (g.scopes)
     AND g.status = 'approved' AND g.expires_at > clock_timestamp() AND t.status = 'active'
     AND NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = g.requested_by AND s.status <> 'active')
$$;

-- Confirma que el intento es el de esta transacción y el de esa persona. Comercio y grupo salen del registro.
CREATE FUNCTION access.enter_as_support(p_access_id uuid, p_user_id uuid)
  RETURNS TABLE (tenant_id uuid, scope text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT a.tenant_id, a.scope
    FROM app.support_accesses a
    JOIN app.support_grants g ON g.tenant_id = a.tenant_id AND g.id = a.grant_id
   WHERE a.id = p_access_id AND g.requested_by = p_user_id
     AND a.reader_pid = pg_backend_pid() AND a.reader_started_at = transaction_timestamp()
     AND a.tenant_id = access.support_tenant(a.scope)
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA access FROM PUBLIC;
REVOKE ALL ON SCHEMA access FROM saas_app, saas_worker, saas_support;
GRANT USAGE ON SCHEMA access TO saas_app, saas_support;
GRANT EXECUTE ON FUNCTION access.support_tenant(text), access.enter_as_support(uuid, uuid) TO saas_support;
GRANT EXECUTE ON FUNCTION
  access.memberships_of_user(uuid),
  access.enter_as_member(uuid, uuid),
  access.enter_by_slug(text),
  access.enter_by_integration(text, text)
TO saas_app;
