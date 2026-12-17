-- Autenticación (diseño F1-B5, §6.1). Sin comercio y sin RLS: se protegen con permisos.
-- Better Auth no crea ni cambia tablas. Una prueba compara estas con las que espera.

CREATE TABLE auth.users (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text        NOT NULL,
  -- En minúsculas: Better Auth las busca así.
  email              text        NOT NULL UNIQUE CHECK (email = lower(email)),
  email_verified     boolean     NOT NULL DEFAULT false,
  image              text,
  two_factor_enabled boolean     NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth.sessions (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  -- Secreto sin cifrar: quien lea esta tabla puede suplantar sesiones abiertas (diseño F1-B5, §4).
  token         text        NOT NULL UNIQUE,
  -- Si ESTA sesión pasó por el segundo factor. No basta con que la cuenta lo tenga activo.
  second_factor boolean     NOT NULL DEFAULT false,
  ip_address    text,
  user_agent    text,
  expires_at    timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_id_idx ON auth.sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON auth.sessions (expires_at);

CREATE TABLE auth.accounts (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  account_id               text        NOT NULL,
  provider_id              text        NOT NULL,
  password                 text,
  access_token             text,
  refresh_token            text,
  id_token                 text,
  access_token_expires_at  timestamptz,
  refresh_token_expires_at timestamptz,
  scope                    text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, account_id)
);
CREATE INDEX accounts_user_id_idx ON auth.accounts (user_id);

CREATE TABLE auth.verifications (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text        NOT NULL,
  value      text        NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verifications_identifier_idx ON auth.verifications (identifier);
CREATE INDEX verifications_expires_at_idx ON auth.verifications (expires_at);

CREATE TABLE auth.two_factors (
  id                        uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- UNIQUE: dos altas a la vez no pueden dejar dos secretos.
  user_id                   uuid        NOT NULL UNIQUE REFERENCES auth.users (id) ON DELETE CASCADE,
  secret                    text        NOT NULL,
  backup_codes              text        NOT NULL,
  verified                  boolean     NOT NULL DEFAULT false,
  failed_verification_count integer     NOT NULL DEFAULT 0,
  locked_until              timestamptz
);

-- Límites por dirección IP. La gestiona Better Auth, que borra las filas vencidas.
CREATE TABLE auth.rate_limits (
  id           uuid    PRIMARY KEY DEFAULT gen_random_uuid(),
  key          text    NOT NULL UNIQUE,
  count        integer NOT NULL,
  last_request bigint  NOT NULL
);

-- Espera creciente por cuenta. Tabla propia: Better Auth borraría estas filas de rate_limits.
CREATE TABLE auth.login_attempts (
  key           text        PRIMARY KEY,
  failures      integer     NOT NULL,
  blocked_until timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

GRANT USAGE ON SCHEMA auth TO saas_auth;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON auth.users, auth.sessions, auth.accounts, auth.verifications, auth.two_factors, auth.rate_limits, auth.login_attempts
  TO saas_auth;
