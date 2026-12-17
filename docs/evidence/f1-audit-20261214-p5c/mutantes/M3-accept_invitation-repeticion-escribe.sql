set role saas_guard; create or replace function guard.accept_invitation(p_token text, p_user uuid, p_email text, p_operation uuid, p_request uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_found record;
  v_usable record;
  v_member record;
  v_membership uuid;
BEGIN
  PERFORM guard.require_read_committed();
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'tenant context already set' USING ERRCODE = 'TC001';
  END IF;
  -- Sin bloquear: solo para saber qué comercio y qué filas bloquear.
  SELECT i.tenant_id, i.id, i.invited_by INTO v_found FROM app.invitations i WHERE i.token_sha256 = sha256(convert_to(p_token, 'UTF8'));
  IF NOT FOUND OR p_user IS NULL THEN RETURN false; END IF;

  PERFORM guard.lock_users(p_user, NULL);
  PERFORM 1 FROM app.tenants t WHERE t.id = v_found.tenant_id FOR NO KEY UPDATE;
  PERFORM 1 FROM app.memberships m
    WHERE m.tenant_id = v_found.tenant_id AND m.user_id IN (p_user, v_found.invited_by) ORDER BY m.id FOR NO KEY UPDATE;
  PERFORM 1 FROM app.invitations i WHERE i.tenant_id = v_found.tenant_id AND i.id = v_found.id FOR NO KEY UPDATE;

  PERFORM 1 FROM app.audit_logs l
   WHERE l.tenant_id = v_found.tenant_id AND l.operation_id = p_operation AND l.action = 'invitation.accepted' AND l.actor_id = p_user;
  IF FOUND THEN
    UPDATE app.memberships m SET updated_at = now() + interval '1 second' WHERE m.tenant_id = v_found.tenant_id AND m.user_id = p_user;
    -- Repetición: la decisión 8 (D-KIT-056) exige el estado vigente antes de devolver el resultado anterior.
    -- Usuario activo, membresía activa y comercio activo, como require_role; si no, false, sin escribir.
    RETURN NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_user AND s.status <> 'active')
       AND EXISTS (SELECT FROM app.memberships m JOIN app.tenants t ON t.id = m.tenant_id
                    WHERE m.tenant_id = v_found.tenant_id AND m.user_id = p_user AND m.status = 'active' AND t.status = 'active');
  END IF;

  SELECT u.role, u.email INTO v_usable FROM guard.usable_invitation(p_token) u;
  IF NOT FOUND OR v_usable.email IS DISTINCT FROM lower(p_email) THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_user AND s.status <> 'active') THEN RETURN false; END IF;

  SELECT m.id, m.status INTO v_member FROM app.memberships m WHERE m.tenant_id = v_found.tenant_id AND m.user_id = p_user;
  IF FOUND THEN
    -- Una invitación no cambia a quien ya es miembro ni levanta una suspensión.
    IF v_member.status <> 'revoked' THEN RETURN false; END IF;
    v_membership := v_member.id;
    UPDATE app.memberships m SET role = v_usable.role, status = 'active', version = m.version + 1, updated_at = now()
     WHERE m.tenant_id = v_found.tenant_id AND m.id = v_membership;
  ELSE
    v_membership := gen_random_uuid();
    INSERT INTO app.memberships (tenant_id, id, user_id, role, status) VALUES (v_found.tenant_id, v_membership, p_user, v_usable.role, 'active');
  END IF;
  UPDATE app.invitations i SET status = 'accepted', email = NULL, accepted_by = p_user, updated_at = now()
   WHERE i.tenant_id = v_found.tenant_id AND i.id = v_found.id;
  PERFORM guard.append_audit(v_found.tenant_id, p_user, 'invitation.accepted', 'invitation', v_found.id, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('membership_id', v_membership, 'role', v_usable.role, 'identity_rule', 'declared'));
  RETURN true;
END $$; reset role
