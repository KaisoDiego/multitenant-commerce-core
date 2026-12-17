set role saas_resolver; create or replace function access.support_tenant(p_scope text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT a.tenant_id
    FROM app.support_accesses a
    JOIN app.support_grants g ON g.tenant_id = a.tenant_id AND g.id = a.grant_id
    JOIN app.tenants t ON t.id = a.tenant_id
   WHERE a.reader_pid = pg_backend_pid() AND a.reader_started_at = transaction_timestamp()
     AND a.opened_at > clock_timestamp() - interval '35 seconds'
     AND a.scope = p_scope AND a.scope = ANY (g.scopes)
     AND g.status = 'approved' AND g.expires_at > clock_timestamp() AND t.status = 'active'
     AND NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = g.requested_by AND s.status <> 'active')
$$; reset role
