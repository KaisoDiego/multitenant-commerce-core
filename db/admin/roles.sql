-- Lo ejecuta el administrador de PostgreSQL, conectado a la base del producto (diseño F1-B4, §2).
-- Sin contraseñas: se asignan aparte. Hasta entonces nadie puede conectarse con estos roles.
-- Se puede repetir: así una base anterior recibe los roles y esquemas nuevos.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['saas_owner', 'saas_resolver', 'saas_guard', 'saas_migrator', 'saas_app', 'saas_worker', 'saas_auth', 'saas_platform', 'saas_support'] LOOP
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I', r);
    END IF;
  END LOOP;
END $$;

ALTER ROLE saas_owner    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE saas_resolver NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE saas_guard    NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE saas_migrator LOGIN   NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE saas_app      LOGIN   NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE saas_worker   LOGIN   NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE saas_auth     LOGIN   NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE saas_platform LOGIN   NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE saas_support  LOGIN   NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;

-- Única pertenencia del producto. Nadie puede asumir saas_resolver ni saas_guard.
GRANT saas_owner TO saas_migrator WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;

DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO saas_migrator, saas_app, saas_worker, saas_auth, saas_platform, saas_support', current_database());
END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
-- El registro de migraciones vive en public: no contiene datos de comercios.
GRANT USAGE, CREATE ON SCHEMA public TO saas_owner;

CREATE SCHEMA IF NOT EXISTS app    AUTHORIZATION saas_owner;
CREATE SCHEMA IF NOT EXISTS access AUTHORIZATION saas_resolver;
CREATE SCHEMA IF NOT EXISTS guard  AUTHORIZATION saas_guard;
CREATE SCHEMA IF NOT EXISTS auth   AUTHORIZATION saas_owner;

-- Global a propósito: limitado a un esquema, este REVOKE no tiene efecto.
ALTER DEFAULT PRIVILEGES FOR ROLE saas_owner    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE saas_resolver REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE saas_guard    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
