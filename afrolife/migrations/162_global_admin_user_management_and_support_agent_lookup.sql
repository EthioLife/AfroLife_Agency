CREATE POLICY users_global_admin_platform_read ON users FOR SELECT
  USING (
    current_setting('app.role',true)='global_admin'
    AND app_platform_tenant_id() IS NULL
  );

CREATE POLICY users_global_admin_platform_update ON users FOR UPDATE
  USING (
    current_setting('app.role',true)='global_admin'
    AND app_platform_tenant_id() IS NULL
  )
  WITH CHECK (
    current_setting('app.role',true)='global_admin'
    AND app_platform_tenant_id() IS NULL
  );

CREATE OR REPLACE FUNCTION app_is_active_agent(target_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM users
    WHERE id=target_user
      AND role IN ('master_agent','field_agent')
      AND active=true
  )
$$;

REVOKE ALL ON FUNCTION app_is_active_agent(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_is_active_agent(uuid) TO "{{role}}";

CREATE OR REPLACE FUNCTION validate_support_case_intake()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.category='agent_complaint'
     AND NOT app_is_active_agent(NEW.subject_user_id) THEN
    RAISE EXCEPTION 'Agent complaints must identify an active Agent';
  END IF;
  IF NEW.category IN ('safety','fraud','privacy','legal') THEN
    NEW.priority := 'urgent';
  END IF;
  RETURN NEW;
END
$$;
