-- Única vía para cambiar miembros, invitaciones, configuración, estados, catálogo, inventario y auditoría (diseños F1-B6 a F1-B8).
-- Las instala el administrador de PostgreSQL con `db:install guard`, que actúa como saas_guard, retira
-- todo lo anterior y compara el resultado con guard-functions.lock.json. Cambiarlas exige revisión humana.
--
-- Orden único de bloqueos (§2.1). Toda función lo respeta, y por eso no se bloquean entre sí:
--   1 app.user_states, por identificador, y después app.platform_admins
--   2 app.tenants   3 app.memberships, por id   4 invitación, operación de cuenta, autorización o acceso de soporte;
--     o, en el catálogo, categoría, producto, variante y SKU, en ese orden (F1-B7 §5.1); después el inventario (4e)
--     y su registro (4f) (F1-B8 §5.1)
--   5 cadena de auditoría del comercio   6 cadena de la plataforma
--
-- Códigos de error: GD001 aislamiento no admitido · GD002 sin comercio en el contexto · GD003 sin permiso ·
-- GD004 versión anticuada · GD005 último Owner · GD006 no existe · GD007 el estado no lo permite ·
-- GD008 invitación pendiente · GD009 operación de cuenta no válida · GD010 dato no válido.
-- GD011 slug en uso · GD013 no puede decidir su propia solicitud · GD014 auditoría en duda · GD015 disco no durable ·
-- GD016 nombre o SKU en uso · GD017 existencias insuficientes · GD018 clave de idempotencia con otro contenido.
-- GD012 es de las tablas inalterables (auditoría y registros del inventario); IN001, de los disparadores del inventario. TC001 igual que en access-functions.sql.

-- ───────────────────────── Internas: ningún rol de ejecución puede llamarlas ─────────────────────────

-- C1. Con una imagen antigua, dos Owner que se degradan a la vez podrían dejar cero.
CREATE FUNCTION guard.require_read_committed() RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'read committed required' USING ERRCODE = 'GD001';
  END IF;
END $$;

-- C2. El comercio sale solo del contexto que fijó enter_as_member.
CREATE FUNCTION guard.context_tenant() RETURNS uuid
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_tenant text := coalesce(current_setting('app.tenant_id', true), '');
BEGIN
  IF v_tenant = '' THEN RAISE EXCEPTION 'tenant context required' USING ERRCODE = 'GD002'; END IF;
  RETURN v_tenant::uuid;
END $$;

-- Paso 1. Crea la fila si falta, para que haya algo que bloquear.
CREATE FUNCTION guard.lock_users(p_actor uuid, p_affected uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_user uuid;
BEGIN
  FOR v_user IN SELECT DISTINCT u FROM unnest(ARRAY[p_actor, p_affected]) u WHERE u IS NOT NULL ORDER BY u LOOP
    INSERT INTO app.user_states (user_id, status) VALUES (v_user, 'active') ON CONFLICT (user_id) DO NOTHING;
    IF v_user = p_affected THEN
      PERFORM 1 FROM app.user_states s WHERE s.user_id = v_user FOR NO KEY UPDATE;
    ELSE
      PERFORM 1 FROM app.user_states s WHERE s.user_id = v_user FOR SHARE;
    END IF;
  END LOOP;
END $$;

-- Pasos 1 a 3 de toda función que opera en el comercio del contexto.
CREATE FUNCTION guard.lock_for_member(p_actor uuid, p_membership uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_tenant uuid;
BEGIN
  PERFORM guard.require_read_committed();
  v_tenant := guard.context_tenant();
  IF p_actor IS NULL THEN RAISE EXCEPTION 'actor required' USING ERRCODE = 'GD003'; END IF;
  PERFORM guard.lock_users(p_actor, NULL);
  PERFORM 1 FROM app.tenants t WHERE t.id = v_tenant FOR NO KEY UPDATE;
  PERFORM 1 FROM app.memberships m
    WHERE m.tenant_id = v_tenant AND (m.user_id = p_actor OR m.id = p_membership) ORDER BY m.id FOR NO KEY UPDATE;
  RETURN v_tenant;
END $$;

-- Después de bloquear: se lee otra vez, con la versión ya confirmada de cada fila.
CREATE FUNCTION guard.require_role(p_tenant uuid, p_actor uuid, p_roles text[]) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM 1
    FROM app.memberships m
    JOIN app.tenants t ON t.id = m.tenant_id
    JOIN app.user_states s ON s.user_id = m.user_id
   WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.role = ANY (p_roles)
     AND m.status = 'active' AND t.status = 'active' AND s.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'GD003'; END IF;
END $$;

-- Paso 1, para quien actúa desde la plataforma. Se llama después de lock_users.
CREATE FUNCTION guard.require_platform_admin(p_actor uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM app.platform_admins a WHERE a.user_id = p_actor AND a.status = 'active' FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_actor AND s.status = 'active') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'GD003';
  END IF;
END $$;

-- Owner que puede administrar el comercio: membresía activa y usuario no suspendido.
CREATE FUNCTION guard.is_available_owner(p_tenant uuid, p_user uuid) RETURNS boolean
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (SELECT FROM app.memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.role = 'owner' AND m.status = 'active')
     AND NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_user AND s.status <> 'active')
$$;

-- Cada campo: longitud en bytes, dos puntos, contenido y coma. Un nulo es `-,`, distinto de vacío, `0:,` (§6.2).
CREATE FUNCTION guard.hash_fields(VARIADIC p_fields text[]) RETURNS bytea
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT sha256(convert_to(string_agg(
           CASE WHEN f.value IS NULL THEN '-,' ELSE octet_length(convert_to(f.value, 'UTF8'))::text || ':' || f.value || ',' END, '' ORDER BY f.position), 'UTF8'))
    FROM unnest(p_fields) WITH ORDINALITY AS f (value, position)
$$;

CREATE FUNCTION guard.genesis_hash(p_chain uuid) RETURNS bytea
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT sha256(convert_to('SAAS-AUDIT-V1-GENESIS' || p_chain::text, 'UTF8')) $$;

-- El orden de los campos es parte del formato.
CREATE FUNCTION guard.audit_hash(p_record app.audit_logs) RETURNS bytea
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT guard.hash_fields(
    p_record.version, p_record.chain_id::text, p_record.number::text, encode(p_record.previous_hash, 'hex'), p_record.id::text, p_record.tenant_id::text,
    ((extract(epoch FROM p_record.occurred_at) * 1000000)::bigint)::text, p_record.actor_type, p_record.actor_id::text, p_record.action,
    p_record.object_type, p_record.object_id::text, p_record.result, p_record.operation_id::text, p_record.request_id::text, p_record.reason, p_record.context)
$$;

-- Añade un registro a una cadena que ya está bloqueada.
CREATE FUNCTION guard.write_record(p_chain app.audit_chains, p_record app.audit_logs) RETURNS app.audit_chains
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  p_record.version := 'SAAS-AUDIT-V1';
  p_record.chain_id := p_chain.id;
  p_record.tenant_id := p_chain.tenant_id;
  p_record.number := p_chain.last_number + 1;
  p_record.previous_hash := p_chain.last_hash;
  p_record.id := gen_random_uuid();
  p_record.occurred_at := clock_timestamp();
  p_record.hash := guard.audit_hash(p_record);
  INSERT INTO app.audit_logs SELECT p_record.*;
  p_chain.last_number := p_record.number;
  p_chain.last_hash := p_record.hash;
  UPDATE app.audit_chains c SET last_number = p_chain.last_number, last_hash = p_chain.last_hash WHERE c.id = p_chain.id;
  RETURN p_chain;
END $$;

-- Pasos 5 y 6. Única escritura en la auditoría. `p_tenant` nulo es la cadena de la plataforma.
CREATE FUNCTION guard.append_audit(
  p_tenant uuid, p_actor uuid, p_action text, p_object_type text, p_object uuid, p_result text,
  p_operation uuid, p_request uuid, p_reason text, p_context jsonb) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_chain app.audit_chains;
  v_record app.audit_logs;
  v_first app.audit_logs;
  v_id uuid := gen_random_uuid();
BEGIN
  -- NULLS NOT DISTINCT: tampoco puede haber dos cadenas de plataforma.
  IF NOT EXISTS (SELECT FROM app.audit_chains c WHERE c.tenant_id = p_tenant OR (p_tenant IS NULL AND c.tenant_id IS NULL)) THEN
    INSERT INTO app.audit_chains (id, tenant_id, last_number, last_hash) VALUES (v_id, p_tenant, 0, guard.genesis_hash(v_id)) ON CONFLICT DO NOTHING;
  END IF;
  SELECT * INTO STRICT v_chain FROM app.audit_chains c
   WHERE c.tenant_id = p_tenant OR (p_tenant IS NULL AND c.tenant_id IS NULL) FOR NO KEY UPDATE;

  IF v_chain.last_number = 0 THEN
    v_first.actor_type := 'system';
    v_first.action := 'chain.created';
    v_first.object_type := 'audit_chain';
    v_first.object_id := v_chain.id;
    v_first.result := 'ok';
    v_first.request_id := p_request;
    v_chain := guard.write_record(v_chain, v_first);
  END IF;

  v_record.actor_type := CASE WHEN p_actor IS NULL THEN 'command' ELSE 'user' END;
  v_record.actor_id := p_actor;
  v_record.action := p_action;
  v_record.object_type := p_object_type;
  v_record.object_id := p_object;
  v_record.result := p_result;
  v_record.operation_id := p_operation;
  v_record.request_id := p_request;
  v_record.reason := p_reason;
  v_record.context := p_context::text;
  PERFORM guard.write_record(v_chain, v_record);

  -- Así, borrar entera la cadena de un comercio deja rastro en la de la plataforma.
  IF p_tenant IS NOT NULL AND v_first.action IS NOT NULL THEN
    PERFORM guard.append_audit(NULL, p_actor, 'tenant.chain_created', 'audit_chain', v_chain.id, 'ok', NULL, p_request, NULL, jsonb_build_object('tenant_id', p_tenant));
  END IF;
END $$;

-- Invitación que hoy podría aceptarse. Quien invitó debe seguir siendo Owner.
CREATE FUNCTION guard.usable_invitation(p_token text)
  RETURNS TABLE (tenant_id uuid, id uuid, email text, role text, expires_at timestamptz, tenant_name text)
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT i.tenant_id, i.id, i.email, i.role, i.expires_at, t.name
    FROM app.invitations i
    JOIN app.tenants t ON t.id = i.tenant_id
   WHERE i.token_sha256 = sha256(convert_to(p_token, 'UTF8')) AND i.status = 'pending' AND i.expires_at > clock_timestamp()
     AND t.status = 'active' AND guard.is_available_owner(i.tenant_id, i.invited_by)
$$;

-- Los motivos los escribe una persona: un correo acabaría en la auditoría, que no se puede borrar.
CREATE FUNCTION guard.require_reason(p_reason text) RETURNS void
  LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 1 AND 500 OR position('@' IN p_reason) > 0 THEN
    RAISE EXCEPTION 'reason required, without addresses' USING ERRCODE = 'GD010';
  END IF;
END $$;

-- Registra el paso de una operación de cuenta en la cadena de la plataforma.
CREATE FUNCTION guard.audit_operation(p_operation app.account_operations, p_result text) RETURNS void
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT guard.append_audit(NULL, p_operation.actor_id, p_operation.action, 'user', p_operation.user_id, p_result, p_operation.id,
    p_operation.request_id, p_operation.reason, CASE WHEN p_operation.replaces IS NULL THEN NULL ELSE jsonb_build_object('replaces', p_operation.replaces) END)
$$;

-- ───────────────────────────────────────── Miembros ─────────────────────────────────────────

-- Devuelve la versión nueva de la membresía.
CREATE FUNCTION guard.change_member(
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
  IF FOUND THEN RETURN (v_done::json ->> 'version')::integer; END IF;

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
END $$;

-- Devuelve la versión nueva del comercio.
CREATE FUNCTION guard.update_tenant(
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
  IF FOUND THEN RETURN (v_done::json ->> 'version')::integer; END IF;

  SELECT t.name, t.timezone, t.version INTO STRICT v_current FROM app.tenants t WHERE t.id = v_tenant;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF NOT EXISTS (SELECT FROM pg_timezone_names z WHERE z.name = p_timezone) THEN RAISE EXCEPTION 'unknown timezone' USING ERRCODE = 'GD010'; END IF;

  UPDATE app.tenants t SET name = p_name, timezone = p_timezone, version = t.version + 1, updated_at = now() WHERE t.id = v_tenant;
  -- El nombre puede ser el de una persona: solo consta qué cambió.
  PERFORM guard.append_audit(v_tenant, p_actor, 'tenant.updated', 'tenant', v_tenant, 'ok', p_operation, p_request, NULL, jsonb_build_object(
    'version', p_version + 1, 'name_changed', v_current.name <> p_name, 'timezone_changed', v_current.timezone <> p_timezone));
  RETURN p_version + 1;
END $$;

-- ──────────────────────────────────────── Invitaciones ────────────────────────────────────────

CREATE FUNCTION guard.create_invitation(
  p_actor uuid, p_email text, p_role text, p_token_sha256 bytea, p_operation uuid, p_request uuid)
  RETURNS TABLE (invitation_id uuid, valid_until timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done uuid;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner']);
  SELECT l.object_id INTO v_done FROM app.audit_logs l
   WHERE l.tenant_id = v_tenant AND l.operation_id = p_operation AND l.action = 'invitation.created' AND l.actor_id = p_actor;
  IF FOUND THEN
    RETURN QUERY SELECT i.id, i.expires_at FROM app.invitations i WHERE i.tenant_id = v_tenant AND i.id = v_done;
    RETURN;
  END IF;

  PERFORM 1 FROM app.invitations i WHERE i.tenant_id = v_tenant AND i.email = lower(p_email) AND i.status = 'pending' FOR NO KEY UPDATE;
  UPDATE app.invitations i SET status = 'expired', email = NULL, updated_at = now()
   WHERE i.tenant_id = v_tenant AND i.email = lower(p_email) AND i.status = 'pending' AND i.expires_at <= clock_timestamp();
  IF EXISTS (SELECT FROM app.invitations i WHERE i.tenant_id = v_tenant AND i.email = lower(p_email) AND i.status = 'pending') THEN
    RAISE EXCEPTION 'invitation already pending' USING ERRCODE = 'GD008';
  END IF;

  invitation_id := gen_random_uuid();
  valid_until := clock_timestamp() + interval '72 hours';
  INSERT INTO app.invitations (tenant_id, id, token_sha256, email, role, status, identity_rule, invited_by, expires_at)
  VALUES (v_tenant, invitation_id, p_token_sha256, lower(p_email), p_role, 'pending', 'declared', p_actor, valid_until);
  PERFORM guard.append_audit(v_tenant, p_actor, 'invitation.created', 'invitation', invitation_id, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('role', p_role, 'identity_rule', 'declared'));
  RETURN NEXT;
END $$;

CREATE FUNCTION guard.revoke_invitation(p_actor uuid, p_invitation uuid, p_operation uuid, p_request uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_status text;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner']);
  PERFORM 1 FROM app.audit_logs l
   WHERE l.tenant_id = v_tenant AND l.operation_id = p_operation AND l.action = 'invitation.revoked' AND l.actor_id = p_actor;
  IF FOUND THEN RETURN; END IF;

  SELECT i.status INTO v_status FROM app.invitations i WHERE i.tenant_id = v_tenant AND i.id = p_invitation FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invitation not found' USING ERRCODE = 'GD006'; END IF;
  IF v_status <> 'pending' THEN RAISE EXCEPTION 'invitation not pending' USING ERRCODE = 'GD007'; END IF;
  UPDATE app.invitations i SET status = 'revoked', email = NULL, updated_at = now() WHERE i.tenant_id = v_tenant AND i.id = p_invitation;
  PERFORM guard.append_audit(v_tenant, p_actor, 'invitation.revoked', 'invitation', p_invitation, 'ok', p_operation, p_request, NULL, NULL);
END $$;

-- Lo único visible antes de aceptar. Ni el correo invitado, ni quién invita, ni otros miembros.
CREATE FUNCTION guard.preview_invitation(p_token text)
  RETURNS TABLE (tenant_name text, role text, valid_until timestamptz)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT u.tenant_name, u.role, u.expires_at FROM guard.usable_invitation(p_token) u $$;

-- Comprueba, crea la membresía y consume la invitación. Nunca fija el comercio en el contexto: quien
-- acepta no ve nada de él hasta entrar como miembro en otra transacción (§3.1). Falso: no vale, sin motivo.
CREATE FUNCTION guard.accept_invitation(p_token text, p_user uuid, p_email text, p_operation uuid, p_request uuid) RETURNS boolean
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
END $$;

-- C4. Intención de crear la cuenta de una persona invitada. Es la única forma de que la API cree una:
-- comprueba aquí que el correo sea el invitado. Como máximo diez intentos por invitación.
CREATE FUNCTION guard.begin_invited_account(p_token text, p_email text, p_operation uuid, p_user uuid, p_request uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_invitation uuid;
  v_operation app.account_operations;
BEGIN
  PERFORM guard.require_read_committed();
  PERFORM 1 FROM app.invitations i WHERE i.token_sha256 = sha256(convert_to(p_token, 'UTF8')) FOR NO KEY UPDATE;
  SELECT u.id INTO v_invitation FROM guard.usable_invitation(p_token) u WHERE u.email = lower(p_email);
  IF NOT FOUND THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM app.account_operations o WHERE o.id = p_operation AND o.user_id = p_user AND o.invitation_id = v_invitation) THEN RETURN true; END IF;
  IF (SELECT count(*) FROM app.account_operations o WHERE o.invitation_id = v_invitation) >= 10 THEN RETURN false; END IF;
  INSERT INTO app.account_operations (id, action, user_id, actor_id, origin, status, invitation_id, request_id)
  VALUES (p_operation, 'account.created', p_user, p_user, session_user, 'pending', v_invitation, p_request) RETURNING * INTO v_operation;
  PERFORM guard.audit_operation(v_operation, 'started');
  RETURN true;
END $$;

-- ───────────────────────────────── Denegaciones (bloque 4, §8.3) ─────────────────────────────────

-- Una por persona, comercio y hora, y como máximo diez por persona y hora: probar identificadores al azar
-- no puede llenar la tabla. Verdadero si la anotó.
CREATE FUNCTION guard.record_denial(p_user uuid, p_tenant uuid, p_cause text, p_request uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_try integer;
BEGIN
  PERFORM guard.require_read_committed();
  IF p_user IS NULL OR p_tenant IS NULL OR p_cause IS NULL OR p_cause NOT IN ('not_a_member', 'missing_capability') THEN
    RAISE EXCEPTION 'invalid denial' USING ERRCODE = 'GD010';
  END IF;
  -- Dos veces: la primera evita bloquear la cadena; la segunda, ya con ella bloqueada, decide.
  FOR v_try IN 1..2 LOOP
    IF (SELECT count(*) >= 10 OR count(*) FILTER (WHERE l.object_id = p_tenant) > 0 FROM app.audit_logs l
         WHERE l.action = 'access.denied' AND l.actor_id = p_user AND l.occurred_at > clock_timestamp() - interval '1 hour') THEN
      RETURN false;
    END IF;
    PERFORM 1 FROM app.audit_chains c WHERE c.tenant_id IS NULL FOR NO KEY UPDATE;
  END LOOP;
  PERFORM guard.append_audit(NULL, p_user, 'access.denied', 'tenant', p_tenant, 'denied', NULL, p_request, NULL, jsonb_build_object('cause', p_cause));
  RETURN true;
END $$;

-- ─────────────────────────── Operaciones que cruzan `auth` y `app` (§6.5) ───────────────────────────

-- Paso 1: intención. Cada credencial tiene su lista cerrada de acciones.
CREATE FUNCTION guard.begin_account_operation(
  p_operation uuid, p_action text, p_user uuid, p_actor uuid, p_reason text, p_request uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_operation app.account_operations;
  v_state boolean := p_action = 'user.reactivated';
BEGIN
  PERFORM guard.require_read_committed();
  IF p_operation IS NULL OR p_user IS NULL OR p_action IS NULL OR NOT (CASE session_user
       -- Desde la API, cada persona solo actúa sobre su cuenta.
       WHEN 'saas_app' THEN p_actor IS NOT DISTINCT FROM p_user AND p_action IN (
         'account.password_changed', 'account.second_factor_activated', 'account.second_factor_removed', 'account.backup_codes_regenerated')
       WHEN 'saas_platform' THEN p_action IN ('user.reactivated', 'account.created', 'account.password_reset', 'account.second_factor_removed')
       ELSE false END) THEN
    RAISE EXCEPTION 'operation not allowed' USING ERRCODE = 'GD009';
  END IF;
  IF v_state OR p_reason IS NOT NULL OR (session_user = 'saas_platform' AND p_actor IS NOT NULL) THEN
    PERFORM guard.require_reason(p_reason);
  END IF;

  IF v_state THEN PERFORM guard.lock_users(p_actor, p_user); END IF;
  -- saas_platform sin actor es el comando del servidor. Con actor es una ruta, que solo crea cuentas y reactiva.
  IF session_user = 'saas_platform' AND p_actor IS NOT NULL THEN
    IF p_action NOT IN ('account.created', 'user.reactivated') THEN RAISE EXCEPTION 'operation not allowed' USING ERRCODE = 'GD009'; END IF;
    IF NOT v_state THEN PERFORM guard.lock_users(p_actor, NULL); END IF; -- la cuenta nueva todavía no existe
    PERFORM guard.require_platform_admin(p_actor);
  END IF;
  SELECT * INTO v_operation FROM app.account_operations o WHERE o.id = p_operation FOR NO KEY UPDATE;
  IF FOUND THEN
    IF (v_operation.action, v_operation.user_id, v_operation.origin) IS DISTINCT FROM (p_action, p_user, session_user::text) THEN
      RAISE EXCEPTION 'operation id already used' USING ERRCODE = 'GD009';
    END IF;
    RETURN;
  END IF;
  IF v_state THEN
    IF NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_user AND s.status = 'suspended') THEN
      RAISE EXCEPTION 'user is not suspended' USING ERRCODE = 'GD007';
    END IF;
    -- C3. Una suspensión sin terminar se completa; una reactivación a medias se sustituye suspendiendo otra vez.
    IF EXISTS (SELECT FROM app.account_operations o WHERE o.user_id = p_user AND o.status = 'pending' AND o.action IN ('user.suspended', 'user.reactivated')) THEN
      RAISE EXCEPTION 'state change pending' USING ERRCODE = 'GD009';
    END IF;
  END IF;
  INSERT INTO app.account_operations (id, action, user_id, actor_id, origin, status, request_id, reason)
  VALUES (p_operation, p_action, p_user, p_actor, session_user, 'pending', p_request, p_reason) RETURNING * INTO v_operation;
  PERFORM guard.audit_operation(v_operation, 'started');
END $$;

-- Paso 3: resultado. Repetirlo no hace nada. Devuelve el estado en que quedó.
CREATE FUNCTION guard.finish_account_operation(p_operation uuid, p_result text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_operation app.account_operations;
BEGIN
  PERFORM guard.require_read_committed();
  SELECT * INTO v_operation FROM app.account_operations o WHERE o.id = p_operation AND o.origin = session_user FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'operation not found' USING ERRCODE = 'GD009'; END IF;
  IF v_operation.status <> 'pending' THEN RETURN v_operation.status; END IF;
  IF p_result IS NULL OR NOT (CASE
       WHEN v_operation.action = 'user.suspended' THEN p_result = 'completed'                -- nunca se abandona
       WHEN v_operation.action = 'user.reactivated' THEN p_result IN ('failed', 'not_applied') -- la completa set_user_state
       WHEN p_result = 'unknown' THEN v_operation.action IN ('account.second_factor_activated', 'account.backup_codes_regenerated')
       ELSE p_result IN ('completed', 'failed', 'not_applied') END) THEN
    RAISE EXCEPTION 'result not allowed' USING ERRCODE = 'GD009';
  END IF;
  UPDATE app.account_operations o SET status = p_result, finished_at = now() WHERE o.id = p_operation;
  PERFORM guard.audit_operation(v_operation, p_result);
  RETURN p_result;
END $$;

-- Solo las empezadas con la misma credencial.
CREATE FUNCTION guard.pending_account_operations(p_older_than_seconds integer)
  RETURNS TABLE (operation_id uuid, action text, user_id uuid, replaces uuid)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT o.id, o.action, o.user_id, o.replaces FROM app.account_operations o
   WHERE o.status = 'pending' AND o.origin = session_user AND o.created_at <= clock_timestamp() - make_interval(secs => greatest(p_older_than_seconds, 0))
   ORDER BY o.created_at, o.id
$$;

-- Suspender: desde que se confirma, no puede operar en ningún comercio. Es la intención de la operación; después van
-- el cambio en `auth` y finish_account_operation. Devuelve la operación que hay que terminar, que puede ser otra
-- suspensión ya empezada; la reactivación a medias que sustituye; y los comercios que quedan sin Owner disponible.
-- Reactivar: último paso, después de `auth`. Exige la intención de begin_account_operation, aún pendiente.
CREATE FUNCTION guard.set_user_state(p_operation uuid, p_user uuid, p_status text, p_actor uuid, p_reason text, p_request uuid)
  RETURNS TABLE (operation_id uuid, replaced uuid, tenants_without_owner uuid[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_operation app.account_operations;
  v_pending app.account_operations;
BEGIN
  PERFORM guard.require_read_committed();
  IF p_operation IS NULL OR p_user IS NULL OR p_status IS NULL OR p_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'invalid state' USING ERRCODE = 'GD010';
  END IF;
  PERFORM guard.lock_users(p_actor, p_user);
  IF p_actor IS NOT NULL THEN PERFORM guard.require_platform_admin(p_actor); END IF;
  SELECT * INTO v_operation FROM app.account_operations o WHERE o.id = p_operation FOR NO KEY UPDATE;

  IF p_status = 'active' THEN
    IF v_operation.id IS NULL OR v_operation.action <> 'user.reactivated' OR v_operation.user_id <> p_user OR v_operation.origin <> session_user
       OR v_operation.status NOT IN ('pending', 'completed') THEN
      RAISE EXCEPTION 'reactivation not pending' USING ERRCODE = 'GD009';
    END IF;
    IF v_operation.status = 'pending' THEN
      UPDATE app.user_states s SET status = 'active', updated_at = now() WHERE s.user_id = p_user;
      UPDATE app.account_operations o SET status = 'completed', finished_at = now() WHERE o.id = p_operation;
      PERFORM guard.audit_operation(v_operation, 'completed');
    END IF;
    RETURN QUERY SELECT p_operation, NULL::uuid, ARRAY[]::uuid[];
    RETURN;
  END IF;

  IF v_operation.id IS NULL THEN
    PERFORM guard.require_reason(p_reason);
    SELECT * INTO v_pending FROM app.account_operations o
     WHERE o.user_id = p_user AND o.status = 'pending' AND o.action IN ('user.suspended', 'user.reactivated') FOR NO KEY UPDATE;
    IF v_pending.action = 'user.suspended' THEN
      v_operation := v_pending;
    ELSE
      IF v_pending.id IS NOT NULL THEN
        UPDATE app.account_operations o SET status = 'not_applied', finished_at = now() WHERE o.id = v_pending.id;
        PERFORM guard.audit_operation(v_pending, 'not_applied');
      END IF;
      INSERT INTO app.account_operations (id, action, user_id, actor_id, origin, status, replaces, request_id, reason)
      VALUES (p_operation, 'user.suspended', p_user, p_actor, session_user, 'pending', v_pending.id, p_request, p_reason) RETURNING * INTO v_operation;
      UPDATE app.user_states s SET status = 'suspended', updated_at = now() WHERE s.user_id = p_user;
      PERFORM guard.audit_operation(v_operation, 'started');
    END IF;
  ELSIF v_operation.action <> 'user.suspended' OR v_operation.user_id <> p_user OR v_operation.origin <> session_user THEN
    RAISE EXCEPTION 'operation id already used' USING ERRCODE = 'GD009';
  END IF;
  RETURN QUERY SELECT v_operation.id, v_operation.replaces, ARRAY(
    SELECT m.tenant_id FROM app.memberships m
     WHERE m.user_id = p_user AND m.role = 'owner' AND m.status = 'active'
       AND NOT EXISTS (SELECT FROM app.memberships x WHERE x.tenant_id = m.tenant_id AND x.role = 'owner' AND guard.is_available_owner(x.tenant_id, x.user_id))
     ORDER BY m.tenant_id);
END $$;

-- ───────────────────────────────────────── Plataforma (§4) ─────────────────────────────────────────

-- Ningún rol de ejecución puede llamarla: un administrador comprometido no nombra a otros. La usa el comando
-- `platform:admin`, con la cuenta del administrador de PostgreSQL.
CREATE FUNCTION guard.set_platform_admin(p_user uuid, p_active boolean, p_reason text, p_operation uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_status text;
BEGIN
  PERFORM guard.require_read_committed();
  PERFORM guard.require_reason(p_reason);
  IF p_user IS NULL OR p_active IS NULL THEN RAISE EXCEPTION 'invalid state' USING ERRCODE = 'GD010'; END IF;
  PERFORM guard.lock_users(NULL, p_user);
  SELECT a.status INTO v_status FROM app.platform_admins a WHERE a.user_id = p_user FOR NO KEY UPDATE;
  IF p_active = (coalesce(v_status, 'removed') = 'active') THEN RAISE EXCEPTION 'nothing to change' USING ERRCODE = 'GD007'; END IF;
  INSERT INTO app.platform_admins (user_id, status) VALUES (p_user, CASE WHEN p_active THEN 'active' ELSE 'removed' END)
    ON CONFLICT (user_id) DO UPDATE SET status = excluded.status, updated_at = now();
  PERFORM guard.append_audit(NULL, NULL, CASE WHEN p_active THEN 'platform_admin.added' ELSE 'platform_admin.removed' END, 'user', p_user, 'ok',
    p_operation, NULL, p_reason, NULL);
END $$;

-- Comercio y primer Owner, juntos o ninguno. No recibe un comercio: es la única forma de que la plataforma cree una
-- membresía, y solo en uno nuevo (decisión 3). Devuelve su identificador.
CREATE FUNCTION guard.create_tenant(
  p_actor uuid, p_name text, p_slug text, p_timezone text, p_currency text, p_owner uuid, p_reason text, p_operation uuid, p_request uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid;
  v_membership uuid := gen_random_uuid();
BEGIN
  PERFORM guard.require_read_committed();
  PERFORM guard.require_reason(p_reason);
  IF p_owner IS NULL OR p_operation IS NULL THEN RAISE EXCEPTION 'owner required' USING ERRCODE = 'GD010'; END IF;
  BEGIN
    PERFORM guard.lock_users(p_actor, p_owner);
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'user not found' USING ERRCODE = 'GD006';
  END;
  PERFORM guard.require_platform_admin(p_actor);
  SELECT l.object_id INTO v_tenant FROM app.audit_logs l WHERE l.operation_id = p_operation AND l.action = 'tenant.created' AND l.actor_id = p_actor;
  IF FOUND THEN RETURN v_tenant; END IF;

  IF NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_owner AND s.status = 'active') THEN
    RAISE EXCEPTION 'owner is suspended' USING ERRCODE = 'GD007';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_timezone_names z WHERE z.name = p_timezone) THEN RAISE EXCEPTION 'unknown timezone' USING ERRCODE = 'GD010'; END IF;
  v_tenant := gen_random_uuid();
  BEGIN
    INSERT INTO app.tenants (id, name, slug, status, timezone, currency) VALUES (v_tenant, p_name, p_slug, 'active', p_timezone, p_currency);
  EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'slug in use' USING ERRCODE = 'GD011';
    -- La moneda debe estar en app.currencies (F1-B7 §3.4).
    WHEN check_violation OR not_null_violation OR foreign_key_violation THEN RAISE EXCEPTION 'invalid tenant' USING ERRCODE = 'GD010';
  END;
  INSERT INTO app.memberships (tenant_id, id, user_id, role, status) VALUES (v_tenant, v_membership, p_owner, 'owner', 'active');
  PERFORM guard.append_audit(v_tenant, p_actor, 'tenant.created', 'tenant', v_tenant, 'ok', p_operation, p_request, p_reason,
    jsonb_build_object('owner', p_owner, 'membership_id', v_membership));
  RETURN v_tenant;
END $$;

-- Cierra una solicitud o autorización que ya está bloqueada.
CREATE FUNCTION guard.end_support_grant(p_tenant uuid, p_grant uuid, p_actor uuid, p_operation uuid, p_request uuid, p_cause text) RETURNS void
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
  UPDATE app.support_grants g SET status = 'closed', closed_at = clock_timestamp() WHERE g.tenant_id = p_tenant AND g.id = p_grant;
  SELECT guard.append_audit(p_tenant, p_actor, 'support.grant_closed', 'support_grant', p_grant, 'ok', p_operation, p_request, NULL, jsonb_build_object('cause', p_cause));
$$;

-- Suspendido, nadie entra: ni miembros, ni visitantes, ni soporte. Suspender cierra además las solicitudes y
-- autorizaciones de soporte, para que reactivar no devuelva ninguna. Las membresías no cambian en ningún caso.
CREATE FUNCTION guard.set_tenant_state(p_actor uuid, p_tenant uuid, p_status text, p_reason text, p_operation uuid, p_request uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_action text := CASE p_status WHEN 'suspended' THEN 'tenant.suspended' WHEN 'active' THEN 'tenant.reactivated' END;
  v_status text;
  v_grant uuid;
BEGIN
  PERFORM guard.require_read_committed();
  PERFORM guard.require_reason(p_reason);
  IF v_action IS NULL THEN RAISE EXCEPTION 'invalid state' USING ERRCODE = 'GD010'; END IF;
  PERFORM guard.lock_users(p_actor, NULL);
  PERFORM guard.require_platform_admin(p_actor);
  SELECT t.status INTO v_status FROM app.tenants t WHERE t.id = p_tenant FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'tenant not found' USING ERRCODE = 'GD006'; END IF;
  PERFORM 1 FROM app.audit_logs l WHERE l.tenant_id = p_tenant AND l.operation_id = p_operation AND l.action = v_action AND l.actor_id = p_actor;
  IF FOUND THEN RETURN; END IF;
  IF v_status = p_status THEN RAISE EXCEPTION 'nothing to change' USING ERRCODE = 'GD007'; END IF;

  IF p_status = 'suspended' THEN
    FOR v_grant IN SELECT g.id FROM app.support_grants g WHERE g.tenant_id = p_tenant
                      AND (g.status = 'requested' AND g.request_expires_at > clock_timestamp() OR g.status = 'approved' AND g.expires_at > clock_timestamp())
                    ORDER BY g.id FOR NO KEY UPDATE LOOP
      PERFORM guard.end_support_grant(p_tenant, v_grant, p_actor, NULL, p_request, 'tenant_suspended');
    END LOOP;
  END IF;
  UPDATE app.tenants t SET status = p_status, updated_at = now() WHERE t.id = p_tenant;
  PERFORM guard.append_audit(p_tenant, p_actor, v_action, 'tenant', p_tenant, 'ok', p_operation, p_request, p_reason, NULL);
END $$;

-- ───────────────────────────────────────── Soporte (§5) ─────────────────────────────────────────

-- Pide; no autoriza. Grupos, plazo y motivo quedan fijos desde aquí: ninguna función los cambia después.
CREATE FUNCTION guard.request_support(p_actor uuid, p_tenant uuid, p_scopes text[], p_minutes integer, p_reason text, p_operation uuid, p_request uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_grant uuid := gen_random_uuid();
  v_done uuid;
  v_scopes text[] := ARRAY(SELECT DISTINCT s FROM unnest(p_scopes) s ORDER BY s);
BEGIN
  PERFORM guard.require_read_committed();
  PERFORM guard.require_reason(p_reason);
  PERFORM guard.lock_users(p_actor, NULL);
  PERFORM guard.require_platform_admin(p_actor);
  PERFORM 1 FROM app.tenants t WHERE t.id = p_tenant AND t.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'tenant not available' USING ERRCODE = 'GD006'; END IF;
  SELECT l.object_id INTO v_done FROM app.audit_logs l
   WHERE l.tenant_id = p_tenant AND l.operation_id = p_operation AND l.action = 'support.requested' AND l.actor_id = p_actor;
  IF FOUND THEN RETURN v_done; END IF;
  -- Una a la vez por persona y comercio: insistir no llena la bandeja del Owner.
  IF EXISTS (SELECT FROM app.support_grants g WHERE g.tenant_id = p_tenant AND g.requested_by = p_actor
              AND (g.status = 'requested' AND g.request_expires_at > clock_timestamp() OR g.status = 'approved' AND g.expires_at > clock_timestamp())) THEN
    RAISE EXCEPTION 'support already requested' USING ERRCODE = 'GD007';
  END IF;
  BEGIN
    INSERT INTO app.support_grants (tenant_id, id, requested_by, reason, scopes, duration_minutes, status, request_expires_at)
    VALUES (p_tenant, v_grant, p_actor, p_reason, v_scopes, p_minutes, 'requested', clock_timestamp() + interval '24 hours');
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'invalid request' USING ERRCODE = 'GD010';
  END;
  PERFORM guard.append_audit(p_tenant, p_actor, 'support.requested', 'support_grant', v_grant, 'ok', p_operation, p_request, p_reason,
    jsonb_build_object('scopes', to_jsonb(v_scopes), 'minutes', p_minutes));
  RETURN v_grant;
END $$;

-- Solo un Owner del comercio, y nunca quien lo pidió. El plazo empieza aquí.
CREATE FUNCTION guard.decide_support(p_actor uuid, p_grant uuid, p_decision text, p_operation uuid, p_request uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_grant app.support_grants;
  v_now timestamptz;
BEGIN
  SELECT * INTO v_grant FROM app.support_grants g WHERE g.tenant_id = v_tenant AND g.id = p_grant FOR NO KEY UPDATE;
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner']);
  PERFORM 1 FROM app.audit_logs l WHERE l.tenant_id = v_tenant AND l.operation_id = p_operation AND l.action = 'support.decided' AND l.actor_id = p_actor;
  IF FOUND THEN RETURN; END IF;
  IF v_grant.id IS NULL THEN RAISE EXCEPTION 'request not found' USING ERRCODE = 'GD006'; END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'invalid decision' USING ERRCODE = 'GD010'; END IF;
  IF v_grant.requested_by = p_actor THEN RAISE EXCEPTION 'own request' USING ERRCODE = 'GD013'; END IF;
  v_now := clock_timestamp();
  IF v_grant.status <> 'requested' OR v_grant.request_expires_at <= v_now THEN RAISE EXCEPTION 'request not pending' USING ERRCODE = 'GD007'; END IF;
  UPDATE app.support_grants g SET status = p_decision, decided_by = p_actor, decided_at = v_now,
         expires_at = CASE WHEN p_decision = 'approved' THEN v_now + make_interval(mins => g.duration_minutes) END
   WHERE g.tenant_id = v_tenant AND g.id = p_grant;
  PERFORM guard.append_audit(v_tenant, p_actor, 'support.decided', 'support_grant', p_grant, 'ok', p_operation, p_request, NULL, jsonb_build_object('decision', p_decision));
END $$;

-- La cierra un Owner, desde su comercio, o quien la pidió, desde la plataforma.
CREATE FUNCTION guard.close_support_grant(p_actor uuid, p_grant uuid, p_operation uuid, p_request uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_platform boolean := session_user = 'saas_platform';
  v_tenant uuid;
  v_grant app.support_grants;
BEGIN
  IF v_platform THEN
    PERFORM guard.require_read_committed();
    PERFORM guard.lock_users(p_actor, NULL);
    PERFORM guard.require_platform_admin(p_actor);
    SELECT g.tenant_id INTO v_tenant FROM app.support_grants g WHERE g.id = p_grant AND g.requested_by = p_actor;
    PERFORM 1 FROM app.tenants t WHERE t.id = v_tenant FOR NO KEY UPDATE;
  ELSE
    v_tenant := guard.lock_for_member(p_actor, NULL);
    PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner']);
  END IF;
  SELECT * INTO v_grant FROM app.support_grants g WHERE g.tenant_id = v_tenant AND g.id = p_grant FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'grant not found' USING ERRCODE = 'GD006'; END IF;
  PERFORM 1 FROM app.audit_logs l WHERE l.tenant_id = v_tenant AND l.operation_id = p_operation AND l.action = 'support.grant_closed' AND l.actor_id = p_actor;
  IF FOUND THEN RETURN; END IF;
  IF v_grant.status NOT IN ('requested', 'approved') THEN RAISE EXCEPTION 'grant already closed' USING ERRCODE = 'GD007'; END IF;
  PERFORM guard.end_support_grant(v_tenant, p_grant, p_actor, p_operation, p_request, CASE WHEN v_platform THEN 'requester' ELSE 'owner' END);
END $$;

-- Ajuste A3. Las propias, con el estado que tienen ahora. Nada del comercio, salvo cuál es.
CREATE FUNCTION guard.own_support_grants(p_actor uuid)
  RETURNS TABLE (grant_id uuid, tenant_id uuid, reason text, scopes text[], duration_minutes integer, status text, created_at timestamptz, valid_until timestamptz)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT g.id, g.tenant_id, g.reason, g.scopes, g.duration_minutes,
         CASE WHEN g.status = 'requested' AND g.request_expires_at <= clock_timestamp() OR g.status = 'approved' AND g.expires_at <= clock_timestamp()
              THEN 'expired' ELSE g.status END,
         g.created_at, coalesce(g.expires_at, g.request_expires_at)
    FROM app.support_grants g
   WHERE g.requested_by = p_actor AND EXISTS (SELECT FROM app.platform_admins a WHERE a.user_id = p_actor AND a.status = 'active')
   ORDER BY g.created_at DESC, g.id LIMIT 100
$$;

-- Registra el intento ANTES de leer, en su propia transacción (§5.1). Solo cuando esta se confirma, la transacción
-- lectora indicada puede ver algo. `p_reader_started` va como texto para no perder los microsegundos.
CREATE FUNCTION guard.open_support_access(
  p_actor uuid, p_grant uuid, p_scope text, p_access uuid, p_reader_pid integer, p_reader_started text, p_request uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid;
  v_grant app.support_grants;
BEGIN
  PERFORM guard.require_read_committed();
  -- El COMMIT de esta transacción debe esperar al disco, aunque la sesión pidiera lo contrario.
  IF current_setting('fsync') <> 'on' THEN RAISE EXCEPTION 'durable storage required' USING ERRCODE = 'GD015'; END IF;
  PERFORM set_config('synchronous_commit', 'on', true);

  PERFORM guard.lock_users(p_actor, NULL);
  PERFORM guard.require_platform_admin(p_actor);
  SELECT g.tenant_id INTO v_tenant FROM app.support_grants g WHERE g.id = p_grant AND g.requested_by = p_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'grant not found' USING ERRCODE = 'GD006'; END IF;
  PERFORM 1 FROM app.tenants t WHERE t.id = v_tenant AND t.status = 'active' FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'tenant not available' USING ERRCODE = 'GD007'; END IF;
  SELECT * INTO STRICT v_grant FROM app.support_grants g WHERE g.tenant_id = v_tenant AND g.id = p_grant FOR NO KEY UPDATE;
  IF v_grant.status <> 'approved' OR v_grant.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'grant not in force' USING ERRCODE = 'GD007'; END IF;
  IF p_scope IS NULL OR NOT p_scope = ANY (v_grant.scopes) THEN RAISE EXCEPTION 'scope not granted' USING ERRCODE = 'GD003'; END IF;

  INSERT INTO app.support_accesses (tenant_id, id, grant_id, scope, reader_pid, reader_started_at, opened_at, status)
  VALUES (v_tenant, p_access, p_grant, p_scope, p_reader_pid, p_reader_started::timestamptz, clock_timestamp(), 'open');
  PERFORM guard.append_audit(v_tenant, p_actor, 'support.opened', 'support_access', p_access, 'started', p_access, p_request, NULL,
    jsonb_build_object('grant_id', p_grant, 'scope', p_scope));
  -- Con la auditoría alterada no hay accesos nuevos (§6.3). Después de escribir: la cadena ya está bloqueada y la
  -- verificación no puede marcarla entre medias.
  IF EXISTS (SELECT FROM app.audit_chains c WHERE (c.tenant_id = v_tenant OR c.tenant_id IS NULL) AND c.in_doubt) THEN
    RAISE EXCEPTION 'audit in doubt' USING ERRCODE = 'GD014';
  END IF;
END $$;

-- Resultado y cantidad de filas, nunca su contenido. Devuelve cómo quedó: los datos solo se entregan con `completed`.
-- No exige que el administrador siga activo: perder el permiso no puede impedir anotar lo que ya ocurrió.
CREATE FUNCTION guard.close_support_access(p_access uuid, p_result text, p_rows integer, p_request uuid) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_access app.support_accesses;
  v_actor uuid;
BEGIN
  PERFORM guard.require_read_committed();
  SELECT * INTO v_access FROM app.support_accesses a WHERE a.id = p_access FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'access not found' USING ERRCODE = 'GD006'; END IF;
  IF v_access.status <> 'open' THEN RETURN v_access.status; END IF;
  -- `unknown` es de la reconciliación: antes de cinco minutos, quien lee todavía puede anotar el resultado.
  IF p_result IS NULL OR p_result NOT IN ('completed', 'failed', 'unknown') OR (p_result = 'completed') <> (p_rows IS NOT NULL) OR p_rows < 0
     OR (p_result = 'unknown' AND v_access.opened_at > clock_timestamp() - interval '5 minutes') THEN
    RAISE EXCEPTION 'result not allowed' USING ERRCODE = 'GD010';
  END IF;
  UPDATE app.support_accesses a SET status = p_result, row_count = p_rows, closed_at = clock_timestamp() WHERE a.id = p_access;
  SELECT g.requested_by INTO STRICT v_actor FROM app.support_grants g WHERE g.id = v_access.grant_id;
  PERFORM guard.append_audit(v_access.tenant_id, v_actor, 'support.closed', 'support_access', p_access, p_result, p_access, p_request, NULL,
    jsonb_build_object('grant_id', v_access.grant_id, 'scope', v_access.scope, 'rows', p_rows));
  RETURN p_result;
END $$;

-- Ajuste A3. Intentos sin resultado, para que la reconciliación los cierre como desconocidos.
CREATE FUNCTION guard.pending_support_accesses() RETURNS TABLE (access_id uuid)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT a.id FROM app.support_accesses a
   WHERE a.status = 'open' AND a.opened_at <= clock_timestamp() - interval '5 minutes' ORDER BY a.opened_at, a.id
$$;

-- ───────────────────────────── Verificación y checkpoints (§6.3 y §6.4) ─────────────────────────────

-- Recalcula cada cadena y devuelve solo su estado, nunca registros. Con una discrepancia marca la cadena
-- y la devuelve: si lanzara un error, la marca se perdería (C5). Parcial: desde el último checkpoint confirmado.
CREATE FUNCTION guard.verify_chains(p_full boolean)
  RETURNS TABLE (chain_id uuid, last_number bigint, last_hash text, in_doubt boolean, problem_number bigint, problem text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_chain record;
  v_row record;
  v_checkpoint json;
  v_known json;
  v_next bigint;
  v_hash bytea;
BEGIN
  PERFORM guard.require_read_committed();
  IF NOT coalesce(p_full, true) THEN
    SELECT k.content::json INTO v_checkpoint FROM app.audit_checkpoints k WHERE k.status = 'confirmed' ORDER BY k.number DESC LIMIT 1;
  END IF;

  -- La de plataforma, al final: es el último bloqueo.
  FOR v_chain IN SELECT c.id FROM app.audit_chains c ORDER BY c.tenant_id IS NULL, c.id LOOP
    v_known := (SELECT e.value FROM json_array_elements(v_checkpoint -> 'chains') e WHERE e.value ->> 'id' = v_chain.id::text);
    v_next := coalesce((v_known ->> 'number')::bigint, 1);
    v_hash := CASE WHEN v_known IS NULL THEN guard.genesis_hash(v_chain.id) END;
    chain_id := v_chain.id;
    problem_number := NULL;
    problem := NULL;
    -- Una sola consulta: la cadena y sus registros se ven en el mismo instante.
    FOR v_row IN
      SELECT c.tenant_id, c.last_number AS chain_number, c.last_hash AS chain_hash, c.in_doubt AS chain_doubt, l.number AS found, l AS record,
             l.previous_hash, l.hash, l.action, l.tenant_id AS record_tenant
        FROM app.audit_chains c LEFT JOIN app.audit_logs l ON l.chain_id = c.id AND l.number >= v_next
       WHERE c.id = v_chain.id ORDER BY l.number LOOP
      last_number := v_row.chain_number;
      last_hash := encode(v_row.chain_hash, 'hex');
      in_doubt := v_row.chain_doubt;
      EXIT WHEN v_row.found IS NULL;
      problem := CASE
        WHEN v_row.found > v_next THEN 'missing_record'
        WHEN v_row.found < v_next THEN 'repeated_number'
        WHEN v_row.previous_hash IS DISTINCT FROM v_hash AND v_hash IS NOT NULL THEN 'broken_link'
        WHEN v_row.found = 1 AND v_row.action <> 'chain.created' THEN 'wrong_genesis'
        WHEN v_row.hash IS DISTINCT FROM guard.audit_hash(v_row.record) OR v_row.record_tenant IS DISTINCT FROM v_row.tenant_id THEN 'altered_record'
        WHEN v_known IS NOT NULL AND v_row.found = (v_known ->> 'number')::bigint AND encode(v_row.hash, 'hex') <> v_known ->> 'hash' THEN 'checkpoint_mismatch'
      END;
      IF problem IS NOT NULL THEN problem_number := v_next; EXIT; END IF;
      v_hash := v_row.hash;
      v_next := v_next + 1;
    END LOOP;
    IF problem IS NULL AND (last_number <> v_next - 1 OR last_hash IS DISTINCT FROM encode(v_hash, 'hex')) THEN
      problem := CASE WHEN last_number > v_next - 1 OR v_hash IS NULL THEN 'missing_record' ELSE 'head_mismatch' END;
      problem_number := CASE WHEN problem = 'missing_record' THEN v_next ELSE v_next - 1 END;
    END IF;
    IF problem IS NOT NULL AND NOT in_doubt THEN
      UPDATE app.audit_chains c SET in_doubt = true WHERE c.id = v_chain.id;
      in_doubt := true;
    END IF;
    RETURN NEXT;
  END LOOP;

  -- Cadenas borradas enteras: su creación consta en la de plataforma o en el checkpoint.
  FOR v_chain IN
    SELECT l.object_id AS id FROM app.audit_logs l WHERE v_checkpoint IS NULL AND l.action = 'tenant.chain_created'
    UNION SELECT (e.value ->> 'id')::uuid FROM json_array_elements(v_checkpoint -> 'chains') e
    EXCEPT SELECT c.id FROM app.audit_chains c
    ORDER BY id LOOP
    chain_id := v_chain.id;
    last_number := NULL;
    last_hash := NULL;
    in_doubt := NULL;
    problem_number := 1;
    problem := 'missing_chain';
    RETURN NEXT;
  END LOOP;
END $$;

-- Prepara el contenido exacto que se enviará fuera, o devuelve el que ya estaba preparado. Antes verifica lo
-- nuevo, y escribe en él lo que acaba de verificar. Con una discrepancia no prepara nada y devuelve cuál es.
CREATE FUNCTION guard.prepare_checkpoint()
  RETURNS TABLE (checkpoint_number bigint, content text, sha256 text, prepared_at timestamptz, problem_chain uuid, problem_number bigint, problem text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_last record;
  v_chain record;
  v_chains json[] := ARRAY[]::json[];
BEGIN
  PERFORM guard.require_read_committed();
  PERFORM pg_advisory_xact_lock(hashtextextended('app.audit_checkpoints', 0)); -- un publicador cada vez
  RETURN QUERY SELECT k.number, k.content, encode(k.sha256, 'hex'), k.created_at, NULL::uuid, NULL::bigint, NULL::text
    FROM app.audit_checkpoints k WHERE k.status = 'prepared';
  IF FOUND THEN RETURN; END IF;

  FOR v_chain IN SELECT * FROM guard.verify_chains(false) v ORDER BY v.chain_id LOOP
    IF v_chain.problem IS NOT NULL OR v_chain.in_doubt THEN
      problem_chain := v_chain.chain_id;
      problem_number := v_chain.problem_number;
      problem := coalesce(v_chain.problem, 'in_doubt');
      RETURN NEXT;
    END IF;
    v_chains := v_chains || json_build_object('id', v_chain.chain_id, 'number', v_chain.last_number, 'hash', v_chain.last_hash);
  END LOOP;
  IF problem IS NOT NULL THEN RETURN; END IF;

  SELECT k.number, encode(k.sha256, 'hex') AS sha256 INTO v_last FROM app.audit_checkpoints k ORDER BY k.number DESC LIMIT 1;
  checkpoint_number := coalesce(v_last.number, 0) + 1;
  prepared_at := clock_timestamp();
  content := json_build_object('version', 'SAAS-CHECKPOINT-V1', 'number', checkpoint_number, 'previous', v_last.sha256,
    'created_at', ((extract(epoch FROM prepared_at) * 1000000)::bigint)::text, 'chains', array_to_json(v_chains))::text;
  sha256 := encode(pg_catalog.sha256(convert_to(content, 'UTF8')), 'hex');
  INSERT INTO app.audit_checkpoints (number, content, sha256, status, created_at) VALUES (checkpoint_number, content, decode(sha256, 'hex'), 'prepared', prepared_at);
  RETURN NEXT;
END $$;

-- Solo después de leerlo de vuelta en el destino: `p_sha256` es la huella de lo leído, no la de lo enviado.
CREATE FUNCTION guard.confirm_checkpoint(p_number bigint, p_sha256 text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_checkpoint record;
BEGIN
  PERFORM guard.require_read_committed();
  SELECT encode(k.sha256, 'hex') AS sha256, k.status INTO v_checkpoint FROM app.audit_checkpoints k WHERE k.number = p_number FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkpoint not found' USING ERRCODE = 'GD006'; END IF;
  IF v_checkpoint.sha256 IS DISTINCT FROM p_sha256 THEN RAISE EXCEPTION 'checkpoint does not match' USING ERRCODE = 'GD007'; END IF;
  IF v_checkpoint.status = 'prepared' THEN
    UPDATE app.audit_checkpoints k SET status = 'confirmed', confirmed_at = now() WHERE k.number = p_number;
  END IF;
END $$;

-- ──────────────────────────────── Catálogo (diseño F1-B7) ────────────────────────────────
-- Orden de bloqueos (§5.1): 1 a 3 con lock_for_member; después categoría, producto, variante y SKU; al
-- final, la cadena de auditoría. Nunca FOR UPDATE: chocaría con los FOR KEY SHARE de las foráneas.
-- Los errores de las restricciones se traducen aquí, sin repetir sus reglas: GD010 valor no válido,
-- GD016 nombre o SKU en uso (DETAIL dice cuál). La auditoría va fuera del bloque que traduce errores.

-- Espacios al borde fuera y uno solo entre palabras (§3.6). La tabla exige lo mismo.
CREATE FUNCTION guard.normalized(p_text text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
  RETURN btrim(regexp_replace(p_text, '\s+', ' ', 'g'));

-- Error de una restricción del catálogo, en el código que entiende la aplicación.
CREATE FUNCTION guard.raise_catalog_error(p_state text, p_constraint text) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_state = '23505' THEN
    RAISE EXCEPTION 'value in use' USING ERRCODE = 'GD016', DETAIL = CASE WHEN starts_with(p_constraint, 'catalog_skus') THEN 'sku' ELSE 'name' END;
  END IF;
  RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010';
END $$;

-- Paso 4d. Asigna, cambia o quita el SKU de un producto directo o de una variante. Devuelve si cambió.
CREATE FUNCTION guard.set_sku(p_tenant uuid, p_product uuid, p_variant uuid, p_sku text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_current record;
BEGIN
  SELECT s.id, s.sku INTO v_current FROM app.catalog_skus s
   WHERE s.tenant_id = p_tenant AND (s.product_id = p_product OR s.variant_id = p_variant) FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    IF p_sku IS NULL THEN RETURN false; END IF;
    INSERT INTO app.catalog_skus (tenant_id, sku, product_id, product_mode, variant_id)
    VALUES (p_tenant, p_sku, p_product, CASE WHEN p_product IS NULL THEN NULL ELSE 'direct' END, p_variant);
    RETURN true;
  END IF;
  IF p_sku IS NULL THEN
    DELETE FROM app.catalog_skus s WHERE s.tenant_id = p_tenant AND s.id = v_current.id;
    RETURN true;
  END IF;
  IF v_current.sku = p_sku THEN RETURN false; END IF;
  UPDATE app.catalog_skus s SET sku = p_sku WHERE s.tenant_id = p_tenant AND s.id = v_current.id;
  RETURN true;
END $$;

-- Resultado anterior de la misma operación identificada (§5.2), o NULL. Quien lo devuelve comprueba antes la
-- autorización vigente con require_role (decisión 8 de F1-B9): el identificador no es una autorización.
CREATE FUNCTION guard.earlier_result(p_tenant uuid, p_actor uuid, p_operation uuid, p_action text) RETURNS app.audit_logs
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
  RETURN (SELECT l FROM app.audit_logs l
           WHERE l.tenant_id = p_tenant AND l.operation_id = p_operation AND l.action = p_action AND l.actor_id = p_actor);

-- Paso 4a. La categoría debe existir en este comercio. Se referencia sin cambiarla.
CREATE FUNCTION guard.reference_category(p_tenant uuid, p_category uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_category IS NULL THEN RETURN; END IF;
  PERFORM 1 FROM app.categories c WHERE c.tenant_id = p_tenant AND c.id = p_category FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'category not found' USING ERRCODE = 'GD006'; END IF;
END $$;

-- Paso 4b para variantes. Devuelve la modalidad del producto.
CREATE FUNCTION guard.reference_product(p_tenant uuid, p_product uuid) RETURNS text
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_mode text;
BEGIN
  SELECT p.sale_mode INTO v_mode FROM app.products p WHERE p.tenant_id = p_tenant AND p.id = p_product FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product not found' USING ERRCODE = 'GD006'; END IF;
  RETURN v_mode;
END $$;

-- Nombres de los campos que cambian, sin sus valores (§6).
CREATE FUNCTION guard.changed_fields(p_pairs jsonb) RETURNS jsonb
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
  RETURN coalesce((SELECT jsonb_agg(k ORDER BY k) FROM jsonb_each(p_pairs) e(k, v) WHERE (v -> 0) IS DISTINCT FROM (v -> 1)), '[]'::jsonb);

CREATE FUNCTION guard.create_category(
  p_actor uuid, p_name text, p_description text, p_display_order integer, p_operation uuid, p_request uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'category.created');
  v_id uuid := gen_random_uuid();
  v_state text;
  v_constraint text;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN v_done.object_id; END IF;
  BEGIN
    INSERT INTO app.categories (tenant_id, id, name, description, display_order)
    VALUES (v_tenant, v_id, guard.normalized(p_name), p_description, coalesce(p_display_order, 0));
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    PERFORM guard.raise_catalog_error(v_state, v_constraint);
  END;
  PERFORM guard.append_audit(v_tenant, p_actor, 'category.created', 'category', v_id, 'ok', p_operation, p_request, NULL, jsonb_build_object('version', 1));
  RETURN v_id;
END $$;

-- Valores completos: quien llama ya combinó lo que cambia con la versión que leyó. Devuelve la versión nueva.
CREATE FUNCTION guard.update_category(
  p_actor uuid, p_category uuid, p_name text, p_description text, p_display_order integer, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'category.updated');
  v_current record;
  v_changed jsonb;
  v_state text;
  v_constraint text;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  SELECT c.name, c.description, c.display_order, c.version INTO v_current FROM app.categories c
   WHERE c.tenant_id = v_tenant AND c.id = p_category FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'category not found' USING ERRCODE = 'GD006'; END IF;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  v_changed := guard.changed_fields(jsonb_build_object(
    'name', jsonb_build_array(v_current.name, guard.normalized(p_name)),
    'description', jsonb_build_array(v_current.description, p_description),
    'display_order', jsonb_build_array(v_current.display_order, p_display_order)));
  IF jsonb_array_length(v_changed) = 0 THEN RETURN p_version; END IF;
  BEGIN
    UPDATE app.categories c SET name = guard.normalized(p_name), description = p_description, display_order = p_display_order,
           version = c.version + 1, updated_at = now()
     WHERE c.tenant_id = v_tenant AND c.id = p_category;
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    PERFORM guard.raise_catalog_error(v_state, v_constraint);
  END;
  PERFORM guard.append_audit(v_tenant, p_actor, 'category.updated', 'category', p_category, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'changed', v_changed));
  RETURN p_version + 1;
END $$;

CREATE FUNCTION guard.set_category_state(p_actor uuid, p_category uuid, p_status text, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'category.state_changed');
  v_current record;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'inactive') THEN RAISE EXCEPTION 'invalid status' USING ERRCODE = 'GD010'; END IF;
  SELECT c.status, c.version INTO v_current FROM app.categories c WHERE c.tenant_id = v_tenant AND c.id = p_category FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'category not found' USING ERRCODE = 'GD006'; END IF;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF v_current.status = p_status THEN RETURN p_version; END IF;
  UPDATE app.categories c SET status = p_status, version = c.version + 1, updated_at = now() WHERE c.tenant_id = v_tenant AND c.id = p_category;
  PERFORM guard.append_audit(v_tenant, p_actor, 'category.state_changed', 'category', p_category, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'status', jsonb_build_object('from', v_current.status, 'to', p_status)));
  RETURN p_version + 1;
END $$;

-- Directo: precio, unidad y reglas. Con variantes: todos nulos y sin SKU; lo rechazan las restricciones.
CREATE FUNCTION guard.create_product(
  p_actor uuid, p_category uuid, p_name text, p_description text, p_sale_mode text,
  p_unit text, p_quantity_scale integer, p_quantity_step numeric, p_price numeric, p_sku text, p_operation uuid, p_request uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'product.created');
  v_id uuid := gen_random_uuid();
  v_currency record;
  v_state text;
  v_constraint text;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN v_done.object_id; END IF;
  PERFORM guard.reference_category(v_tenant, p_category);
  SELECT t.currency, c.minor_units INTO STRICT v_currency FROM app.tenants t JOIN app.currencies c ON c.code = t.currency WHERE t.id = v_tenant;
  BEGIN
    INSERT INTO app.products (tenant_id, id, category_id, name, description, sale_mode, unit, quantity_scale, quantity_step, price, currency, currency_minor_units)
    VALUES (v_tenant, v_id, p_category, guard.normalized(p_name), p_description, p_sale_mode, p_unit, p_quantity_scale, p_quantity_step, p_price,
            v_currency.currency, v_currency.minor_units);
    PERFORM guard.set_sku(v_tenant, v_id, NULL, p_sku);
    -- Inventario inicial, simple y disponible (F1-B8 §3.4). Un producto con variantes no tiene inventario propio.
    IF p_sale_mode = 'direct' THEN
      INSERT INTO app.inventory (tenant_id, product_id, product_mode, quantity_scale, is_available) VALUES (v_tenant, v_id, 'direct', p_quantity_scale, true);
    END IF;
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    PERFORM guard.raise_catalog_error(v_state, v_constraint);
  END;
  PERFORM guard.append_audit(v_tenant, p_actor, 'product.created', 'product', v_id, 'ok', p_operation, p_request, NULL, jsonb_build_object('version', 1));
  RETURN v_id;
END $$;

-- p_sale_mode es la modalidad que quien llama cree que tiene el producto: si difiere, GD007 (§3.2).
CREATE FUNCTION guard.update_product(
  p_actor uuid, p_product uuid, p_sale_mode text, p_category uuid, p_name text, p_description text,
  p_unit text, p_quantity_scale integer, p_quantity_step numeric, p_price numeric, p_sku text, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'product.updated');
  v_current record;
  v_changed jsonb;
  v_sku_changed boolean;
  v_state text;
  v_constraint text;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  PERFORM guard.reference_category(v_tenant, p_category);
  SELECT p.sale_mode, p.category_id, p.name, p.description, p.unit, p.quantity_scale, p.quantity_step, p.price, p.version INTO v_current
    FROM app.products p WHERE p.tenant_id = v_tenant AND p.id = p_product FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product not found' USING ERRCODE = 'GD006'; END IF;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF p_sale_mode IS DISTINCT FROM v_current.sale_mode THEN RAISE EXCEPTION 'sale mode cannot change' USING ERRCODE = 'GD007'; END IF;
  -- La escala queda fija al crear el producto (F1-B8 §3.3, opción C): no se escribe.
  IF p_quantity_scale IS DISTINCT FROM v_current.quantity_scale THEN RAISE EXCEPTION 'quantity scale cannot change' USING ERRCODE = 'GD007'; END IF;
  v_changed := guard.changed_fields(jsonb_build_object(
    'category_id', jsonb_build_array(v_current.category_id, p_category),
    'name', jsonb_build_array(v_current.name, guard.normalized(p_name)),
    'description', jsonb_build_array(v_current.description, p_description),
    'unit', jsonb_build_array(v_current.unit, p_unit),
    'quantity_step', jsonb_build_array(v_current.quantity_step, p_quantity_step),
    'price', jsonb_build_array(v_current.price, p_price)));
  BEGIN
    v_sku_changed := guard.set_sku(v_tenant, p_product, NULL, p_sku);
    IF jsonb_array_length(v_changed) > 0 THEN
      UPDATE app.products p SET category_id = p_category, name = guard.normalized(p_name), description = p_description, unit = p_unit,
             quantity_step = p_quantity_step, price = p_price
       WHERE p.tenant_id = v_tenant AND p.id = p_product;
    END IF;
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    PERFORM guard.raise_catalog_error(v_state, v_constraint);
  END;
  IF v_sku_changed THEN v_changed := (SELECT jsonb_agg(k ORDER BY k) FROM jsonb_array_elements_text(v_changed || '["sku"]'::jsonb) k); END IF;
  IF jsonb_array_length(v_changed) = 0 THEN RETURN p_version; END IF;
  UPDATE app.products p SET version = p.version + 1, updated_at = now() WHERE p.tenant_id = v_tenant AND p.id = p_product;
  PERFORM guard.append_audit(v_tenant, p_actor, 'product.updated', 'product', p_product, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'changed', v_changed));
  RETURN p_version + 1;
END $$;

CREATE FUNCTION guard.set_product_state(p_actor uuid, p_product uuid, p_status text, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'product.state_changed');
  v_current record;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'inactive') THEN RAISE EXCEPTION 'invalid status' USING ERRCODE = 'GD010'; END IF;
  SELECT p.status, p.version INTO v_current FROM app.products p WHERE p.tenant_id = v_tenant AND p.id = p_product FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product not found' USING ERRCODE = 'GD006'; END IF;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF v_current.status = p_status THEN RETURN p_version; END IF;
  UPDATE app.products p SET status = p_status, version = p.version + 1, updated_at = now() WHERE p.tenant_id = v_tenant AND p.id = p_product;
  PERFORM guard.append_audit(v_tenant, p_actor, 'product.state_changed', 'product', p_product, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'status', jsonb_build_object('from', v_current.status, 'to', p_status)));
  RETURN p_version + 1;
END $$;

CREATE FUNCTION guard.set_product_publication(p_actor uuid, p_product uuid, p_published boolean, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'product.publication_changed');
  v_current record;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  IF p_published IS NULL THEN RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010'; END IF;
  SELECT p.is_published, p.version INTO v_current FROM app.products p WHERE p.tenant_id = v_tenant AND p.id = p_product FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product not found' USING ERRCODE = 'GD006'; END IF;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF v_current.is_published = p_published THEN RETURN p_version; END IF;
  UPDATE app.products p SET is_published = p_published, version = p.version + 1, updated_at = now() WHERE p.tenant_id = v_tenant AND p.id = p_product;
  PERFORM guard.append_audit(v_tenant, p_actor, 'product.publication_changed', 'product', p_product, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'is_published', jsonb_build_object('from', v_current.is_published, 'to', p_published)));
  RETURN p_version + 1;
END $$;

CREATE FUNCTION guard.create_variant(
  p_actor uuid, p_product uuid, p_name text, p_unit text, p_quantity_scale integer, p_quantity_step numeric, p_price numeric, p_sku text,
  p_operation uuid, p_request uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'variant.created');
  v_id uuid := gen_random_uuid();
  v_currency record;
  v_state text;
  v_constraint text;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN v_done.object_id; END IF;
  IF guard.reference_product(v_tenant, p_product) <> 'variants' THEN RAISE EXCEPTION 'direct product' USING ERRCODE = 'GD007'; END IF;
  SELECT t.currency, c.minor_units INTO STRICT v_currency FROM app.tenants t JOIN app.currencies c ON c.code = t.currency WHERE t.id = v_tenant;
  BEGIN
    INSERT INTO app.product_variants (tenant_id, id, product_id, name, unit, quantity_scale, quantity_step, price, currency, currency_minor_units)
    VALUES (v_tenant, v_id, p_product, guard.normalized(p_name), p_unit, p_quantity_scale, p_quantity_step, p_price, v_currency.currency, v_currency.minor_units);
    PERFORM guard.set_sku(v_tenant, NULL, v_id, p_sku);
    INSERT INTO app.inventory (tenant_id, variant_id, quantity_scale, is_available) VALUES (v_tenant, v_id, p_quantity_scale, true);
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    PERFORM guard.raise_catalog_error(v_state, v_constraint);
  END;
  PERFORM guard.append_audit(v_tenant, p_actor, 'variant.created', 'variant', v_id, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', 1, 'product_id', p_product));
  RETURN v_id;
END $$;

CREATE FUNCTION guard.update_variant(
  p_actor uuid, p_product uuid, p_variant uuid, p_name text, p_unit text, p_quantity_scale integer, p_quantity_step numeric, p_price numeric, p_sku text,
  p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'variant.updated');
  v_current record;
  v_changed jsonb;
  v_sku_changed boolean;
  v_state text;
  v_constraint text;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  PERFORM guard.reference_product(v_tenant, p_product);
  SELECT v.name, v.unit, v.quantity_scale, v.quantity_step, v.price, v.version INTO v_current
    FROM app.product_variants v WHERE v.tenant_id = v_tenant AND v.product_id = p_product AND v.id = p_variant FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'variant not found' USING ERRCODE = 'GD006'; END IF;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF p_quantity_scale IS DISTINCT FROM v_current.quantity_scale THEN RAISE EXCEPTION 'quantity scale cannot change' USING ERRCODE = 'GD007'; END IF;
  v_changed := guard.changed_fields(jsonb_build_object(
    'name', jsonb_build_array(v_current.name, guard.normalized(p_name)),
    'unit', jsonb_build_array(v_current.unit, p_unit),
    'quantity_step', jsonb_build_array(v_current.quantity_step, p_quantity_step),
    'price', jsonb_build_array(v_current.price, p_price)));
  BEGIN
    v_sku_changed := guard.set_sku(v_tenant, NULL, p_variant, p_sku);
    IF jsonb_array_length(v_changed) > 0 THEN
      UPDATE app.product_variants v SET name = guard.normalized(p_name), unit = p_unit, quantity_step = p_quantity_step, price = p_price
       WHERE v.tenant_id = v_tenant AND v.id = p_variant;
    END IF;
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    PERFORM guard.raise_catalog_error(v_state, v_constraint);
  END;
  IF v_sku_changed THEN v_changed := (SELECT jsonb_agg(k ORDER BY k) FROM jsonb_array_elements_text(v_changed || '["sku"]'::jsonb) k); END IF;
  IF jsonb_array_length(v_changed) = 0 THEN RETURN p_version; END IF;
  UPDATE app.product_variants v SET version = v.version + 1, updated_at = now() WHERE v.tenant_id = v_tenant AND v.id = p_variant;
  PERFORM guard.append_audit(v_tenant, p_actor, 'variant.updated', 'variant', p_variant, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'product_id', p_product, 'changed', v_changed));
  RETURN p_version + 1;
END $$;

CREATE FUNCTION guard.set_variant_state(p_actor uuid, p_product uuid, p_variant uuid, p_status text, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'variant.state_changed');
  v_current record;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'inactive') THEN RAISE EXCEPTION 'invalid status' USING ERRCODE = 'GD010'; END IF;
  PERFORM guard.reference_product(v_tenant, p_product);
  SELECT v.status, v.version INTO v_current FROM app.product_variants v
   WHERE v.tenant_id = v_tenant AND v.product_id = p_product AND v.id = p_variant FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'variant not found' USING ERRCODE = 'GD006'; END IF;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF v_current.status = p_status THEN RETURN p_version; END IF;
  UPDATE app.product_variants v SET status = p_status, version = v.version + 1, updated_at = now() WHERE v.tenant_id = v_tenant AND v.id = p_variant;
  PERFORM guard.append_audit(v_tenant, p_actor, 'variant.state_changed', 'variant', p_variant, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'product_id', p_product, 'status', jsonb_build_object('from', v_current.status, 'to', p_status)));
  RETURN p_version + 1;
END $$;

-- Visibilidad pública del comercio (§5.3). Misma versión, bloqueos y capacidad que update_tenant.
CREATE FUNCTION guard.set_tenant_visibility(p_actor uuid, p_is_public boolean, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'tenant.visibility_changed');
  v_current record;
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  IF p_is_public IS NULL THEN RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010'; END IF;
  SELECT t.is_public, t.version INTO STRICT v_current FROM app.tenants t WHERE t.id = v_tenant;
  IF v_current.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF v_current.is_public = p_is_public THEN RETURN p_version; END IF;
  UPDATE app.tenants t SET is_public = p_is_public, version = t.version + 1, updated_at = now() WHERE t.id = v_tenant;
  PERFORM guard.append_audit(v_tenant, p_actor, 'tenant.visibility_changed', 'tenant', v_tenant, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'is_public', jsonb_build_object('from', v_current.is_public, 'to', p_is_public)));
  RETURN p_version + 1;
END $$;

-- ──────────────────────────────── Inventario (diseño F1-B8) ────────────────────────────────
-- Pasos de §5: 1 a 3 con lock_for_member; require_role; operación ya hecha (decisión 8 de F1-B9); clave del cliente (solo ajustes);
-- 4e inventario con FOR NO KEY UPDATE; escritura del inventario y su registro (4f); D3 y D4 adelantados con
-- SET CONSTRAINTS ... IMMEDIATE (§3.2.2), fuera del bloque que traduce errores: sus fallos son de guard y
-- llegan como IN001; y al final la auditoría. Las cantidades no van en la auditoría (§6).

-- Errores de las restricciones del inventario y sus registros: siempre GD010. GD017 sale solo de la comprobación
-- previa de existencias; el CHECK detiene lo que se le escape (§5.4).
CREATE FUNCTION guard.raise_inventory_error() RETURNS void
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010';
END $$;

-- Paso 4e. El inventario del comercio, bloqueado.
CREATE FUNCTION guard.lock_inventory(p_tenant uuid, p_inventory uuid) RETURNS app.inventory
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_inventory app.inventory;
BEGIN
  SELECT * INTO v_inventory FROM app.inventory i WHERE i.tenant_id = p_tenant AND i.id = p_inventory FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inventory not found' USING ERRCODE = 'GD006'; END IF;
  RETURN v_inventory;
END $$;

-- Cantidad válida para un inventario: no nula, dentro de numeric(12,3) y con los decimales de su escala.
CREATE FUNCTION guard.valid_quantity(p_quantity numeric, p_scale smallint) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
  RETURN p_quantity IS NOT NULL AND abs(p_quantity) < 1000000000 AND p_quantity = trunc(p_quantity, p_scale);

-- Huella del contenido normalizado de un ajuste (§5.2). trim_scale: 5 y 5.000 son la misma cantidad. Cuerpo de
-- texto, no RETURN: así no depende de hash_fields y `db:install guard` puede retirarlas en cualquier orden.
CREATE FUNCTION guard.adjustment_hash(p_inventory uuid, p_kind text, p_quantity numeric, p_reason text, p_expected_version integer) RETURNS bytea
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT guard.hash_fields(p_inventory::text, p_kind, trim_scale(p_quantity)::text, p_reason, p_expected_version::text) $$;

-- adjustment: suma o resta p_quantity, sin versión, con motivo. count: fija p_quantity, con p_expected_version.
-- Devuelve el movimiento; con la misma clave y el mismo contenido, el movimiento original sin cambiar nada.
CREATE FUNCTION guard.adjust_inventory(
  p_actor uuid, p_inventory uuid, p_kind text, p_quantity numeric, p_reason text, p_expected_version integer, p_client_key text,
  p_operation uuid, p_request uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'inventory.adjusted');
  v_hash bytea;
  v_earlier record;
  v_inventory app.inventory;
  v_after numeric;
  v_movement uuid := gen_random_uuid();
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'movement_id')::uuid; END IF;
  IF p_client_key IS NULL OR p_client_key !~ '^[A-Za-z0-9_-]{8,128}$' OR p_kind IS NULL OR p_kind NOT IN ('adjustment', 'count')
     OR (p_kind = 'adjustment' AND p_expected_version IS NOT NULL) OR (p_kind = 'count' AND (p_expected_version IS NULL OR p_reason IS NOT NULL)) THEN
    RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010';
  END IF;
  -- Clave del cliente (§5.2). Otra petición con la misma clave ya pasó por el bloqueo 2: si confirmó, se ve.
  v_hash := guard.adjustment_hash(p_inventory, p_kind, p_quantity, p_reason, p_expected_version);
  SELECT m.id, m.request_hash INTO v_earlier FROM app.inventory_movements m
   WHERE m.tenant_id = v_tenant AND m.actor_id = p_actor AND m.client_key = p_client_key;
  IF FOUND THEN
    IF v_earlier.request_hash = v_hash THEN RETURN v_earlier.id; END IF;
    RAISE EXCEPTION 'idempotency key reused' USING ERRCODE = 'GD018';
  END IF;

  v_inventory := guard.lock_inventory(v_tenant, p_inventory);
  IF p_kind = 'count' AND v_inventory.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF v_inventory.tracking_mode <> 'quantified' THEN RAISE EXCEPTION 'inventory is not quantified' USING ERRCODE = 'GD007'; END IF;
  IF NOT guard.valid_quantity(p_quantity, v_inventory.quantity_scale) OR (p_kind = 'adjustment' AND p_quantity = 0) OR (p_kind = 'count' AND p_quantity < 0) THEN
    RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010';
  END IF;
  v_after := CASE p_kind WHEN 'adjustment' THEN v_inventory.quantity_on_hand + p_quantity ELSE p_quantity END;
  IF v_after < 0 OR v_after < v_inventory.quantity_reserved THEN RAISE EXCEPTION 'insufficient stock' USING ERRCODE = 'GD017'; END IF;
  BEGIN
    UPDATE app.inventory i SET quantity_on_hand = v_after, version = i.version + 1, updated_at = now()
     WHERE i.tenant_id = v_tenant AND i.id = p_inventory;
    INSERT INTO app.inventory_movements (tenant_id, id, inventory_id, inventory_version, kind, quantity_before, difference, quantity_after, reason,
                                         actor_id, client_key, request_hash, operation_id, request_id)
    VALUES (v_tenant, v_movement, p_inventory, v_inventory.version + 1, p_kind, v_inventory.quantity_on_hand, v_after - v_inventory.quantity_on_hand, v_after,
            p_reason, p_actor, p_client_key, v_hash, p_operation, p_request);
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    PERFORM guard.raise_inventory_error();
  END;
  SET CONSTRAINTS app.require_inventory_record, app.require_record_applied IMMEDIATE;
  PERFORM guard.append_audit(v_tenant, p_actor, 'inventory.adjusted', 'inventory', p_inventory, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', v_inventory.version + 1, 'movement_id', v_movement, 'kind', p_kind));
  RETURN v_movement;
END $$;

-- A quantified, con p_quantity inicial; a simple, con p_is_available y sin reservas (§5.3). Devuelve la versión nueva.
CREATE FUNCTION guard.set_inventory_tracking(
  p_actor uuid, p_inventory uuid, p_mode text, p_quantity numeric, p_is_available boolean, p_version integer, p_operation uuid, p_request uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'inventory.tracking_changed');
  v_inventory app.inventory;
  v_movement uuid := gen_random_uuid();
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('simple', 'quantified')
     OR (p_mode = 'quantified' AND p_is_available IS NOT NULL) OR (p_mode = 'simple' AND (p_quantity IS NOT NULL OR p_is_available IS NULL)) THEN
    RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010';
  END IF;
  v_inventory := guard.lock_inventory(v_tenant, p_inventory);
  IF v_inventory.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF v_inventory.tracking_mode = p_mode THEN RAISE EXCEPTION 'same tracking mode' USING ERRCODE = 'GD007'; END IF;
  IF p_mode = 'quantified' AND (NOT guard.valid_quantity(p_quantity, v_inventory.quantity_scale) OR p_quantity < 0) THEN
    RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010';
  END IF;
  IF p_mode = 'simple' AND v_inventory.quantity_reserved <> 0 THEN RAISE EXCEPTION 'reserved stock' USING ERRCODE = 'GD007'; END IF;
  BEGIN
    IF p_mode = 'quantified' THEN
      UPDATE app.inventory i SET tracking_mode = 'quantified', is_available = NULL, quantity_on_hand = p_quantity, quantity_reserved = 0,
             version = i.version + 1, updated_at = now()
       WHERE i.tenant_id = v_tenant AND i.id = p_inventory;
      INSERT INTO app.inventory_movements (tenant_id, id, inventory_id, inventory_version, kind, quantity_after, actor_id, operation_id, request_id)
      VALUES (v_tenant, v_movement, p_inventory, p_version + 1, 'tracking_started', p_quantity, p_actor, p_operation, p_request);
    ELSE
      UPDATE app.inventory i SET tracking_mode = 'simple', is_available = p_is_available, quantity_on_hand = NULL, quantity_reserved = NULL,
             version = i.version + 1, updated_at = now()
       WHERE i.tenant_id = v_tenant AND i.id = p_inventory;
      INSERT INTO app.inventory_movements (tenant_id, id, inventory_id, inventory_version, kind, quantity_before, available_after, actor_id, operation_id, request_id)
      VALUES (v_tenant, v_movement, p_inventory, p_version + 1, 'tracking_stopped', v_inventory.quantity_on_hand, p_is_available, p_actor, p_operation, p_request);
    END IF;
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    PERFORM guard.raise_inventory_error();
  END;
  SET CONSTRAINTS app.require_inventory_record, app.require_record_applied IMMEDIATE;
  PERFORM guard.append_audit(v_tenant, p_actor, 'inventory.tracking_changed', 'inventory', p_inventory, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'movement_id', v_movement, 'tracking_mode', jsonb_build_object('from', v_inventory.tracking_mode, 'to', p_mode)));
  RETURN p_version + 1;
END $$;

-- Disponibilidad de un inventario simple (§3.2.4). El mismo valor no escribe. Devuelve la versión.
CREATE FUNCTION guard.set_inventory_availability(p_actor uuid, p_inventory uuid, p_is_available boolean, p_version integer, p_operation uuid, p_request uuid)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := guard.lock_for_member(p_actor, NULL);
  v_done app.audit_logs := guard.earlier_result(v_tenant, p_actor, p_operation, 'inventory.availability_changed');
  v_inventory app.inventory;
  v_change uuid := gen_random_uuid();
BEGIN
  PERFORM guard.require_role(v_tenant, p_actor, ARRAY['owner', 'admin']);
  IF v_done.id IS NOT NULL THEN RETURN (v_done.context::json ->> 'version')::integer; END IF;
  IF p_is_available IS NULL THEN RAISE EXCEPTION 'invalid value' USING ERRCODE = 'GD010'; END IF;
  v_inventory := guard.lock_inventory(v_tenant, p_inventory);
  IF v_inventory.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'stale version' USING ERRCODE = 'GD004'; END IF;
  IF v_inventory.tracking_mode <> 'simple' THEN RAISE EXCEPTION 'inventory is quantified' USING ERRCODE = 'GD007'; END IF;
  IF v_inventory.is_available = p_is_available THEN RETURN p_version; END IF;
  BEGIN
    UPDATE app.inventory i SET is_available = p_is_available, version = i.version + 1, updated_at = now()
     WHERE i.tenant_id = v_tenant AND i.id = p_inventory;
    INSERT INTO app.inventory_availability_changes (tenant_id, id, inventory_id, inventory_version, available_before, available_after, actor_id, operation_id, request_id)
    VALUES (v_tenant, v_change, p_inventory, p_version + 1, v_inventory.is_available, p_is_available, p_actor, p_operation, p_request);
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    PERFORM guard.raise_inventory_error();
  END;
  SET CONSTRAINTS app.require_inventory_record, app.require_record_applied IMMEDIATE;
  PERFORM guard.append_audit(v_tenant, p_actor, 'inventory.availability_changed', 'inventory', p_inventory, 'ok', p_operation, p_request, NULL,
    jsonb_build_object('version', p_version + 1, 'change_id', v_change, 'is_available', jsonb_build_object('from', v_inventory.is_available, 'to', p_is_available)));
  RETURN p_version + 1;
END $$;

-- Reconciliación (§5.5). Solo lee, todos los comercios, y no corrige nada: una fila por diferencia.
-- `inventory_without_item` (inventario cuyo elemento no existe o no es directo) completa el paso 1.
CREATE FUNCTION guard.inventory_discrepancies()
  RETURNS TABLE (tenant_id uuid, inventory_id uuid, kind text, version integer, detail text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  i record;
  r record;
  v_item record;
  v_mode text;
  v_quantity numeric;
  v_available boolean;
  v_start integer;
BEGIN
  -- 1. Cada elemento vendible tiene exactamente un inventario.
  RETURN QUERY
    SELECT p.tenant_id, NULL::uuid, 'item_without_inventory'::text, NULL::integer, 'product ' || p.id
      FROM app.products p
     WHERE p.sale_mode = 'direct' AND NOT EXISTS (SELECT FROM app.inventory x WHERE x.tenant_id = p.tenant_id AND x.product_id = p.id)
    UNION ALL
    SELECT v.tenant_id, NULL, 'item_without_inventory', NULL, 'variant ' || v.id
      FROM app.product_variants v WHERE NOT EXISTS (SELECT FROM app.inventory x WHERE x.tenant_id = v.tenant_id AND x.variant_id = v.id)
    UNION ALL
    SELECT x.tenant_id, NULL, 'item_with_several_inventories', NULL, 'product ' || x.product_id
      FROM app.inventory x WHERE x.product_id IS NOT NULL GROUP BY x.tenant_id, x.product_id HAVING count(*) > 1
    UNION ALL
    SELECT x.tenant_id, NULL, 'item_with_several_inventories', NULL, 'variant ' || x.variant_id
      FROM app.inventory x WHERE x.variant_id IS NOT NULL GROUP BY x.tenant_id, x.variant_id HAVING count(*) > 1
    ORDER BY 1, 5;

  FOR i IN SELECT * FROM app.inventory x ORDER BY x.tenant_id, x.id LOOP
    -- 1. Elemento existente, del mismo comercio, vendible y con la misma escala.
    IF i.product_id IS NOT NULL THEN
      SELECT p.quantity_scale, p.sale_mode INTO v_item FROM app.products p WHERE p.tenant_id = i.tenant_id AND p.id = i.product_id;
    ELSE
      SELECT v.quantity_scale, 'direct'::text AS sale_mode INTO v_item FROM app.product_variants v WHERE v.tenant_id = i.tenant_id AND v.id = i.variant_id;
    END IF;
    IF NOT FOUND OR v_item.sale_mode <> 'direct' THEN
      RETURN QUERY SELECT i.tenant_id, i.id, 'inventory_without_item'::text, NULL::integer, NULL::text;
    ELSIF v_item.quantity_scale IS DISTINCT FROM i.quantity_scale THEN
      RETURN QUERY SELECT i.tenant_id, i.id, 'scale_mismatch'::text, NULL::integer, NULL::text;
    END IF;

    -- 2. Cobertura de versiones: exactamente {2, …, V}, una vez cada una, entre las dos tablas.
    RETURN QUERY
      WITH records AS (
        SELECT m.inventory_version AS v FROM app.inventory_movements m WHERE m.tenant_id = i.tenant_id AND m.inventory_id = i.id
        UNION ALL
        SELECT c.inventory_version FROM app.inventory_availability_changes c WHERE c.tenant_id = i.tenant_id AND c.inventory_id = i.id)
      SELECT d.tenant_id, d.inventory_id, d.kind, d.version, NULL::text FROM (
        SELECT i.tenant_id, i.id AS inventory_id, 'version_without_record'::text AS kind, w.v AS version
          FROM generate_series(2, i.version) w(v) WHERE NOT EXISTS (SELECT FROM records r WHERE r.v = w.v)
        UNION ALL
        SELECT DISTINCT i.tenant_id, i.id, 'record_without_change', r.v FROM records r WHERE r.v > i.version
        UNION ALL
        SELECT i.tenant_id, i.id, 'duplicate_record', r.v FROM records r GROUP BY r.v HAVING count(*) > 1) d
      ORDER BY d.version, d.kind;

    -- 3. Reproducción desde la versión 1: simple, con disponibilidad desconocida.
    v_mode := 'simple';
    v_quantity := NULL;
    v_available := NULL;
    FOR r IN
      SELECT m.inventory_version AS v, m.kind AS k, m.quantity_before AS qb, m.difference AS d, m.quantity_after AS qa,
             NULL::boolean AS ab, m.available_after AS aa, m.operation_id AS op
        FROM app.inventory_movements m WHERE m.tenant_id = i.tenant_id AND m.inventory_id = i.id
      UNION ALL
      SELECT c.inventory_version, 'availability', NULL, NULL, NULL, c.available_before, c.available_after, c.operation_id
        FROM app.inventory_availability_changes c WHERE c.tenant_id = i.tenant_id AND c.inventory_id = i.id
      ORDER BY 1, 2
    LOOP
      IF (r.k IN ('adjustment', 'count', 'tracking_stopped') AND v_mode <> 'quantified') OR (r.k IN ('tracking_started', 'availability') AND v_mode <> 'simple') THEN
        RETURN QUERY SELECT i.tenant_id, i.id, 'incompatible_record'::text, r.v, r.k;
      END IF;
      IF (r.qb IS NOT NULL AND r.qb IS DISTINCT FROM v_quantity) OR (r.k = 'availability' AND v_available IS NOT NULL AND r.ab IS DISTINCT FROM v_available) THEN
        RETURN QUERY SELECT i.tenant_id, i.id, 'broken_chain'::text, r.v, r.k;
      END IF;
      IF r.qb IS NOT NULL AND r.d IS NOT NULL AND r.qa IS NOT NULL AND r.qa <> r.qb + r.d THEN
        RETURN QUERY SELECT i.tenant_id, i.id, 'arithmetic'::text, r.v, r.k;
      END IF;
      IF r.k IN ('availability', 'tracking_stopped') THEN
        v_mode := 'simple';
        v_quantity := NULL;
        v_available := r.aa;
      ELSE
        v_mode := 'quantified';
        v_quantity := r.qa;
        v_available := NULL;
      END IF;
      -- 7. Cada registro tiene su auditoría, con su operación, la acción de su tipo y el mismo inventario.
      IF NOT EXISTS (SELECT FROM app.audit_logs l WHERE l.tenant_id = i.tenant_id AND l.operation_id = r.op AND l.object_id = i.id
                       AND l.action = CASE r.k WHEN 'availability' THEN 'inventory.availability_changed'
                                               WHEN 'tracking_started' THEN 'inventory.tracking_changed' WHEN 'tracking_stopped' THEN 'inventory.tracking_changed'
                                               ELSE 'inventory.adjusted' END) THEN
        RETURN QUERY SELECT i.tenant_id, i.id, 'record_without_audit'::text, r.v, r.k;
      END IF;
    END LOOP;

    -- 4. El estado reproducido es el de la fila. La disponibilidad solo se compara si se conoce.
    IF i.tracking_mode IS DISTINCT FROM v_mode OR i.quantity_on_hand IS DISTINCT FROM v_quantity
       OR (v_available IS NOT NULL AND i.is_available IS DISTINCT FROM v_available) THEN
      RETURN QUERY SELECT i.tenant_id, i.id, 'balance_mismatch'::text, i.version, NULL::text;
    END IF;

    -- 5. Por otro camino: el último inicio de seguimiento más las diferencias posteriores.
    IF i.tracking_mode = 'quantified' THEN
      SELECT max(m.inventory_version) INTO v_start FROM app.inventory_movements m
       WHERE m.tenant_id = i.tenant_id AND m.inventory_id = i.id AND m.kind = 'tracking_started';
      IF v_start IS NULL OR i.quantity_on_hand IS DISTINCT FROM (
           (SELECT m.quantity_after FROM app.inventory_movements m WHERE m.tenant_id = i.tenant_id AND m.inventory_id = i.id AND m.inventory_version = v_start)
           + coalesce((SELECT sum(m.difference) FROM app.inventory_movements m WHERE m.tenant_id = i.tenant_id AND m.inventory_id = i.id
                        AND m.kind IN ('adjustment', 'count') AND m.inventory_version > v_start), 0)) THEN
        RETURN QUERY SELECT i.tenant_id, i.id, 'sum_mismatch'::text, i.version, NULL::text;
      END IF;
    END IF;

    -- 6. Forma de la fila.
    IF i.quantity_reserved IS NOT NULL AND i.quantity_reserved <> 0 THEN
      RETURN QUERY SELECT i.tenant_id, i.id, 'reserved_not_zero'::text, i.version, NULL::text;
    END IF;
    IF NOT (CASE i.tracking_mode
              WHEN 'simple' THEN i.is_available IS NOT NULL AND i.quantity_on_hand IS NULL AND i.quantity_reserved IS NULL
              ELSE i.is_available IS NULL AND i.quantity_on_hand IS NOT NULL AND i.quantity_reserved IS NOT NULL END) THEN
      RETURN QUERY SELECT i.tenant_id, i.id, 'mode_shape'::text, i.version, NULL::text;
    END IF;
    IF (i.quantity_on_hand <> trunc(i.quantity_on_hand, i.quantity_scale)) IS TRUE OR (i.quantity_reserved <> trunc(i.quantity_reserved, i.quantity_scale)) IS TRUE THEN
      RETURN QUERY SELECT i.tenant_id, i.id, 'scale_decimals'::text, i.version, NULL::text;
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA guard FROM PUBLIC;
REVOKE ALL ON SCHEMA guard FROM saas_app, saas_worker, saas_platform;
GRANT USAGE ON SCHEMA guard TO saas_app, saas_platform;
GRANT EXECUTE ON FUNCTION
  guard.change_member(uuid, uuid, text, text, integer, uuid, uuid),
  guard.update_tenant(uuid, text, text, integer, uuid, uuid),
  guard.create_invitation(uuid, text, text, bytea, uuid, uuid),
  guard.revoke_invitation(uuid, uuid, uuid, uuid),
  guard.preview_invitation(text),
  guard.accept_invitation(text, uuid, text, uuid, uuid),
  guard.begin_invited_account(text, text, uuid, uuid, uuid),
  guard.record_denial(uuid, uuid, text, uuid),
  guard.decide_support(uuid, uuid, text, uuid, uuid),
  guard.create_category(uuid, text, text, integer, uuid, uuid),
  guard.update_category(uuid, uuid, text, text, integer, integer, uuid, uuid),
  guard.set_category_state(uuid, uuid, text, integer, uuid, uuid),
  guard.create_product(uuid, uuid, text, text, text, text, integer, numeric, numeric, text, uuid, uuid),
  guard.update_product(uuid, uuid, text, uuid, text, text, text, integer, numeric, numeric, text, integer, uuid, uuid),
  guard.set_product_state(uuid, uuid, text, integer, uuid, uuid),
  guard.set_product_publication(uuid, uuid, boolean, integer, uuid, uuid),
  guard.create_variant(uuid, uuid, text, text, integer, numeric, numeric, text, uuid, uuid),
  guard.update_variant(uuid, uuid, uuid, text, text, integer, numeric, numeric, text, integer, uuid, uuid),
  guard.set_variant_state(uuid, uuid, uuid, text, integer, uuid, uuid),
  guard.set_tenant_visibility(uuid, boolean, integer, uuid, uuid),
  guard.adjust_inventory(uuid, uuid, text, numeric, text, integer, text, uuid, uuid),
  guard.set_inventory_tracking(uuid, uuid, text, numeric, boolean, integer, uuid, uuid),
  guard.set_inventory_availability(uuid, uuid, boolean, integer, uuid, uuid)
TO saas_app;
-- guard.inventory_discrepancies() no se concede a ningún rol de ejecución: la llama la administración local (§5.5).
GRANT EXECUTE ON FUNCTION
  guard.begin_account_operation(uuid, text, uuid, uuid, text, uuid),
  guard.finish_account_operation(uuid, text),
  guard.pending_account_operations(integer),
  guard.close_support_grant(uuid, uuid, uuid, uuid)
TO saas_app, saas_platform;
GRANT EXECUTE ON FUNCTION
  guard.set_user_state(uuid, uuid, text, uuid, text, uuid),
  guard.verify_chains(boolean),
  guard.prepare_checkpoint(),
  guard.confirm_checkpoint(bigint, text),
  guard.create_tenant(uuid, text, text, text, text, uuid, text, uuid, uuid),
  guard.set_tenant_state(uuid, uuid, text, text, uuid, uuid),
  guard.request_support(uuid, uuid, text[], integer, text, uuid, uuid),
  guard.own_support_grants(uuid),
  guard.open_support_access(uuid, uuid, text, uuid, integer, text, uuid),
  guard.close_support_access(uuid, text, integer, uuid),
  guard.pending_support_accesses()
TO saas_platform;
