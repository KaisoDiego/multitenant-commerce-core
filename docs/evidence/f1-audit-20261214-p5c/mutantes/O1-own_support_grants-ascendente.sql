set role saas_guard; create or replace function guard.own_support_grants(p_actor uuid)
  RETURNS TABLE (grant_id uuid, tenant_id uuid, reason text, scopes text[], duration_minutes integer, status text, created_at timestamptz, valid_until timestamptz)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT g.id, g.tenant_id, g.reason, g.scopes, g.duration_minutes,
         CASE WHEN g.status = 'requested' AND g.request_expires_at <= clock_timestamp() OR g.status = 'approved' AND g.expires_at <= clock_timestamp()
              THEN 'expired' ELSE g.status END,
         g.created_at, coalesce(g.expires_at, g.request_expires_at)
    FROM app.support_grants g
   WHERE g.requested_by = p_actor AND EXISTS (SELECT FROM app.platform_admins a WHERE a.user_id = p_actor AND a.status = 'active')
   ORDER BY g.created_at ASC, g.id LIMIT 100
$$; reset role
