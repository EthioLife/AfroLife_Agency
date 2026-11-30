DROP POLICY IF EXISTS users_unscoped_super_admin_agent_insert ON users;

CREATE POLICY users_global_admin_provision_insert ON users FOR INSERT
  WITH CHECK (
    id=app_user_creation_id()
    AND current_setting('app.role',true)='global_admin'
    AND app_platform_tenant_id() IS NULL
    AND created_by=app_user_id()
    AND role IN (
      'super_admin','corporate_business_manager','compliance','finance','finance_manager',
      'master_agent','field_agent','customer','worker','property_owner','property_vendor'
    )
    AND active=false
  );
