set role saas_guard; create or replace function guard.update_tenant(
  p_actor uuid, p_name text, p_timezone text, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_current record;
  v_done text;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  SELECT l.context INTO v_done FROM app.audit_logs l
   WHERE l.tenant_id = v_tenant AND l.operation_id = p_operation AND l.action = 'tenant.updated' AND l.actor_id = p_actor;
  IF FOUND THEN UPDATE app.tenants t SET updated_at = now() + interval '1 second' WHERE t.id = v_tenant; RETURN (v_done::json ->> 'version')::integer; END IF;

  SELECT t.name, t.timezone, t.version INTO STRICT v_current FROM app.tenants t WHERE t.id = v_tenant;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF NOT EXISTS (SELECT FROM pg_timezone_names z WHERE z.name = p_timezone) THEN RAISE EXCEPTION 'unknown timezone' USING ERRCODE = 'GD010'; END IF;

  UPDATE app.tenants t SET name = p_name, timezone = p_timezone, version = t.version + 1, updated_at = now() WHERE t.id = v_tenant;
  -- El nombre puede ser el de una persona: solo consta qué cambió.
  PERFORM guard.append_audit(v_tenant, p_actor, 'tenant.updated', 'tenant', v_tenant, 'ok', p_operation, p_request, NULL, jsonb_build_object(
    'version', p_version + 1, 'name_changed', v_current.name <> p_name, 'timezone_changed', v_current.timezone <> p_timezone));
  RETURN p_version + 1;
END $$; reset role
