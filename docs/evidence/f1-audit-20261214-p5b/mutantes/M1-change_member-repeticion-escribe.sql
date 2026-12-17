set role saas_guard; create or replace function guard.change_member(
  p_actor uuid, p_membership uuid, p_role text, p_status text, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, p_membership);
  v_member record;
  v_done text;
BEGIN
  -- Autorización vigente antes que el reintento (decisión 8 de F1-B9).
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner']);
  -- Reintento de algo ya confirmado: mismo resultado, sin repetirlo.
  SELECT l.context INTO v_done FROM app.audit_logs l
   WHERE l.tenant_id = v_tenant AND l.operation_id = p_operation AND l.action = 'member.changed' AND l.actor_id = p_actor;
  IF FOUND THEN UPDATE app.memberships m SET updated_at = now() + interval '1 second' WHERE m.tenant_id = v_tenant AND m.id = p_membership; RETURN (v_done::json ->> 'version')::integer; END IF;

  SELECT m.user_id, m.role, m.status, m.version INTO v_member FROM app.memberships m WHERE m.tenant_id = v_tenant AND m.id = p_membership;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership not found' USING ERRCODE = 'GD006'; END IF;
  IF v_member.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;

  -- Activa: otro rol, suspender o revocar. Suspendida: activar o revocar. Revocada: solo con otra invitación.
  IF v_member.status = 'revoked' OR (v_member.role = p_role AND v_member.status = p_status)
     OR (v_member.role <> p_role AND (v_member.status <> 'active' OR p_status <> 'active')) THEN
    RAISE EXCEPTION 'transition not allowed' USING ERRCODE = 'GD007';
  END IF;

  IF v_member.role = 'owner' AND v_member.status = 'active' AND (p_role <> 'owner' OR p_status <> 'active')
     AND NOT EXISTS (SELECT FROM app.memberships m
                      WHERE m.tenant_id = v_tenant AND m.id <> p_membership AND m.role = 'owner' AND m.status = 'active'
                        AND guard.is_available_owner(v_tenant, m.user_id)) THEN
    RAISE EXCEPTION 'last owner' USING ERRCODE = 'GD005';
  END IF;

  UPDATE app.memberships m SET role = p_role, status = p_status, version = m.version + 1, updated_at = now()
   WHERE m.tenant_id = v_tenant AND m.id = p_membership;
  PERFORM guard.append_audit(v_tenant, p_actor, 'member.changed', 'membership', p_membership, 'ok', p_operation, p_request, NULL, jsonb_build_object(
    'user_id', v_member.user_id, 'version', p_version + 1,
    'from', jsonb_build_object('role', v_member.role, 'status', v_member.status), 'to', jsonb_build_object('role', p_role, 'status', p_status)));
  RETURN p_version + 1;
END $$; reset role
