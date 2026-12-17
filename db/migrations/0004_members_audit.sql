-- Miembros, suspensión de usuarios y auditoría (diseño F1-B6, §7). Ningún rol de ejecución escribe en
-- `app`: solo las funciones de `guard`, que son de saas_guard (db/admin/guard-functions.sql).

ALTER TABLE app.tenants     ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE app.memberships ADD COLUMN version integer NOT NULL DEFAULT 1;

-- Estado del usuario para operar. Sin fila equivale a activo: guard la crea cuando necesita bloquearla (§4.3).
CREATE TABLE app.user_states (
  user_id    uuid        PRIMARY KEY REFERENCES auth.users (id),
  status     text        NOT NULL CHECK (status IN ('active', 'suspended')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.invitations (
  tenant_id     uuid        NOT NULL REFERENCES app.tenants (id),
  id            uuid        NOT NULL DEFAULT gen_random_uuid(),
  -- El enlace lleva el valor original, que no se guarda.
  token_sha256  bytea       NOT NULL UNIQUE CHECK (octet_length(token_sha256) = 32),
  -- Se borra al dejar de estar pendiente.
  email         text        CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  role          text        NOT NULL CHECK (role IN ('owner', 'admin', 'operator')),
  status        text        NOT NULL CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  -- Regla con la que se creó. `verified` llega con P-003; hasta entonces el correo es solo declarado (§3.1).
  identity_rule text        NOT NULL CHECK (identity_rule IN ('declared', 'verified')),
  invited_by    uuid        NOT NULL,
  accepted_by   uuid,
  expires_at    timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, invited_by) REFERENCES app.memberships (tenant_id, user_id),
  CHECK ((status = 'pending') = (email IS NOT NULL)),
  CHECK ((status = 'accepted') = (accepted_by IS NOT NULL))
);
CREATE UNIQUE INDEX invitations_one_pending_idx ON app.invitations (tenant_id, email) WHERE status = 'pending';

-- Una cadena por comercio y una de plataforma, sin comercio (§6.1).
CREATE TABLE app.audit_chains (
  id          uuid    PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid    UNIQUE NULLS NOT DISTINCT REFERENCES app.tenants (id),
  last_number bigint  NOT NULL CHECK (last_number >= 0),
  last_hash   bytea   NOT NULL CHECK (octet_length(last_hash) = 32),
  -- La verificación encontró una alteración. Solo la retira el administrador de PostgreSQL (§6.3).
  in_doubt    boolean NOT NULL DEFAULT false
);

-- La huella cubre todas las columnas salvo `hash`. Añadir una exige una versión nueva del formato (§6.2).
CREATE TABLE app.audit_logs (
  version       text        NOT NULL CHECK (version = 'SAAS-AUDIT-V1'),
  chain_id      uuid        NOT NULL REFERENCES app.audit_chains (id),
  number        bigint      NOT NULL CHECK (number > 0),
  previous_hash bytea       NOT NULL CHECK (octet_length(previous_hash) = 32),
  id            uuid        NOT NULL UNIQUE,
  tenant_id     uuid        REFERENCES app.tenants (id),
  occurred_at   timestamptz NOT NULL,
  actor_type    text        NOT NULL CHECK (actor_type IN ('user', 'command', 'system')),
  actor_id      uuid,
  action        text        NOT NULL CHECK (action IN (
    'chain.created', 'tenant.chain_created', 'tenant.updated', 'member.changed',
    'invitation.created', 'invitation.revoked', 'invitation.accepted', 'access.denied',
    'user.suspended', 'user.reactivated',
    'account.created', 'account.password_changed', 'account.password_reset', 'account.second_factor_activated',
    'account.second_factor_removed', 'account.backup_codes_regenerated',
    -- Reservadas para 6B.
    'tenant.created', 'tenant.suspended', 'tenant.reactivated', 'platform_admin.added', 'platform_admin.removed',
    'support.requested', 'support.decided', 'support.opened', 'support.closed', 'support.grant_closed')),
  object_type   text        NOT NULL CHECK (object_type IN ('audit_chain', 'tenant', 'membership', 'invitation', 'user', 'support_grant', 'support_access')),
  object_id     uuid        NOT NULL,
  result        text        NOT NULL CHECK (result IN ('ok', 'denied', 'started', 'completed', 'failed', 'not_applied', 'unknown')),
  operation_id  uuid,
  request_id    uuid,
  reason        text        CHECK (length(reason) <= 500),
  -- Texto y no jsonb: la huella se calcula sobre lo guardado, sin depender del orden de las claves.
  context       text        CHECK (context IS JSON OBJECT),
  hash          bytea       NOT NULL CHECK (octet_length(hash) = 32),
  PRIMARY KEY (chain_id, number),
  CHECK ((actor_type = 'user') = (actor_id IS NOT NULL))
);
-- Una operación no puede dejar dos veces el mismo registro en una cadena.
CREATE UNIQUE INDEX audit_logs_operation_idx ON app.audit_logs (operation_id, action, result, chain_id) WHERE operation_id IS NOT NULL;
CREATE INDEX audit_logs_tenant_idx ON app.audit_logs (tenant_id, number);
CREATE INDEX audit_logs_denials_idx ON app.audit_logs (actor_id, occurred_at) WHERE action = 'access.denied';

-- Barrera contra errores, también del dueño. Por instrucción actúa aunque el dueño no vea filas. No detiene
-- a quien administre PostgreSQL, que puede desactivarla: para eso están las huellas y los checkpoints.
CREATE FUNCTION app.reject_audit_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'audit records cannot be changed' USING ERRCODE = 'GD012';
END $$;
CREATE TRIGGER audit_logs_rows       BEFORE UPDATE OR DELETE             ON app.audit_logs FOR EACH ROW       EXECUTE FUNCTION app.reject_audit_change();
CREATE TRIGGER audit_logs_statements BEFORE UPDATE OR DELETE OR TRUNCATE ON app.audit_logs FOR EACH STATEMENT EXECUTE FUNCTION app.reject_audit_change();

CREATE TABLE app.audit_checkpoints (
  number       bigint      PRIMARY KEY CHECK (number > 0),
  -- Exactamente lo que se envía fuera.
  content      text        NOT NULL CHECK (content IS JSON OBJECT),
  sha256       bytea       NOT NULL CHECK (octet_length(sha256) = 32),
  status       text        NOT NULL CHECK (status IN ('prepared', 'confirmed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);
-- Mientras uno no se confirme, no se prepara otro.
CREATE UNIQUE INDEX audit_checkpoints_one_prepared_idx ON app.audit_checkpoints (status) WHERE status = 'prepared';

-- Operaciones que cruzan `auth` y `app`: intención y resultado (§6.5).
CREATE TABLE app.account_operations (
  id            uuid        PRIMARY KEY,
  action        text        NOT NULL CHECK (action IN (
    'user.suspended', 'user.reactivated', 'account.created', 'account.password_changed', 'account.password_reset',
    'account.second_factor_activated', 'account.second_factor_removed', 'account.backup_codes_regenerated')),
  -- Sin clave foránea: al crear una cuenta, la intención es anterior al usuario.
  user_id       uuid        NOT NULL,
  actor_id      uuid,
  -- Credencial que la empezó, la única que puede terminarla.
  origin        text        NOT NULL,
  status        text        NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'not_applied', 'unknown')),
  -- Reactivación interrumpida a la que sustituye esta suspensión (C3).
  replaces      uuid        REFERENCES app.account_operations (id),
  invitation_id uuid,
  request_id    uuid,
  reason        text        CHECK (length(reason) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  CHECK ((status = 'pending') = (finished_at IS NULL))
);
-- C3: como máximo un cambio de estado pendiente por usuario.
CREATE UNIQUE INDEX account_operations_one_state_change_idx ON app.account_operations (user_id)
  WHERE status = 'pending' AND action IN ('user.suspended', 'user.reactivated');
CREATE INDEX account_operations_pending_idx   ON app.account_operations (created_at) WHERE status = 'pending';
CREATE INDEX account_operations_invitation_idx ON app.account_operations (invitation_id) WHERE invitation_id IS NOT NULL;

ALTER TABLE app.user_states        ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.invitations        ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.audit_chains       ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.audit_logs         ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.audit_checkpoints  ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE app.account_operations ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON app.invitations FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());
CREATE POLICY tenant_isolation ON app.audit_logs  FOR SELECT TO saas_app USING (tenant_id = app.current_tenant());
CREATE POLICY resolver_lookup  ON app.user_states FOR SELECT TO saas_resolver USING (true);

-- Solo para las funciones de guard. El alcance lo limitan los permisos por columna.
CREATE POLICY guard_access ON app.tenants            FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.memberships        FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.user_states        FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.invitations        FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.audit_chains       FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.audit_logs         FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.audit_checkpoints  FOR ALL TO saas_guard USING (true) WITH CHECK (true);
CREATE POLICY guard_access ON app.account_operations FOR ALL TO saas_guard USING (true) WITH CHECK (true);

GRANT SELECT (tenant_id, id, email, role, status, invited_by, accepted_by, expires_at, created_at) ON app.invitations TO saas_app;
GRANT SELECT (tenant_id, number, id, occurred_at, actor_type, actor_id, action, object_type, object_id, result, operation_id, request_id, reason, context)
  ON app.audit_logs TO saas_app;
GRANT SELECT (user_id, status) ON app.user_states TO saas_resolver;

GRANT USAGE ON SCHEMA app TO saas_guard;
GRANT SELECT (id, name, status, timezone, version), UPDATE (name, timezone, version, updated_at) ON app.tenants TO saas_guard;
GRANT SELECT (tenant_id, id, user_id, role, status, version), INSERT (tenant_id, id, user_id, role, status),
      UPDATE (role, status, version, updated_at) ON app.memberships TO saas_guard;
GRANT SELECT (user_id, status), INSERT (user_id, status), UPDATE (status, updated_at) ON app.user_states TO saas_guard;
GRANT SELECT, INSERT, UPDATE (email, status, accepted_by, updated_at)  ON app.invitations        TO saas_guard;
GRANT SELECT, INSERT, UPDATE (last_number, last_hash, in_doubt)        ON app.audit_chains       TO saas_guard;
GRANT SELECT, INSERT                                                   ON app.audit_logs         TO saas_guard;
GRANT SELECT, INSERT, UPDATE (status, confirmed_at)                    ON app.audit_checkpoints  TO saas_guard;
GRANT SELECT, INSERT, UPDATE (status, finished_at)                     ON app.account_operations TO saas_guard;

-- Autenticación: estado de la cuenta, identidad confirmada por sesión y resultado de cada operación.
ALTER TABLE auth.users    ADD COLUMN status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended'));
ALTER TABLE auth.sessions ADD COLUMN confirmed_at timestamptz;
CREATE TABLE auth.operation_results (
  operation_id uuid        PRIMARY KEY,
  -- `abandoned`: la reconciliación ocupó el sitio para que la operación ya no pueda aplicarse.
  outcome      text        NOT NULL CHECK (outcome IN ('completed', 'abandoned')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON auth.operation_results TO saas_auth;
