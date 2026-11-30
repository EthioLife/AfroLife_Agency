ALTER POLICY users_platform_tenant_scope ON users
  USING (
    NOT app_is_platform_tenant_scoped()
    OR app_can_access_agent(id)
    OR id=app_user_id()
    OR id=app_user_creation_id()
    OR (app_role()='super_admin' AND role='super_admin')
    OR (
      app_role()='super_admin'
      AND app_platform_tenant_id() IS NOT NULL
      AND app_user_phone_lookup(phone)
    )
    OR EXISTS (
      SELECT 1 FROM platform_tenant_users member
      WHERE member.tenant_id=app_platform_tenant_id()
        AND member.user_id=users.id
    )
  )
  WITH CHECK (
    NOT app_is_platform_tenant_scoped()
    OR app_can_access_agent(id)
    OR id=app_user_id()
    OR id=app_user_creation_id()
    OR (app_role()='super_admin' AND role='super_admin')
    OR EXISTS (
      SELECT 1 FROM platform_tenant_users member
      WHERE member.tenant_id=app_platform_tenant_id()
        AND member.user_id=users.id
    )
  );

CREATE POLICY users_assigned_platform_tenant_lifecycle_read ON users FOR SELECT
  USING (
    app_role()='super_admin'
    AND app_platform_tenant_id() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM platform_tenant_users member
      JOIN platform_tenant_admins assigned ON assigned.tenant_id=member.tenant_id
      WHERE member.tenant_id=app_platform_tenant_id()
        AND member.user_id=users.id
        AND assigned.user_id=app_user_id()
    )
  );

CREATE POLICY users_assigned_platform_tenant_lifecycle_update ON users FOR UPDATE
  USING (
    app_role()='super_admin'
    AND app_platform_tenant_id() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM platform_tenant_users member
      JOIN platform_tenant_admins assigned ON assigned.tenant_id=member.tenant_id
      WHERE member.tenant_id=app_platform_tenant_id()
        AND member.user_id=users.id
        AND assigned.user_id=app_user_id()
    )
  )
  WITH CHECK (
    app_role()='super_admin'
    AND app_platform_tenant_id() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM platform_tenant_users member
      JOIN platform_tenant_admins assigned ON assigned.tenant_id=member.tenant_id
      WHERE member.tenant_id=app_platform_tenant_id()
        AND member.user_id=users.id
        AND assigned.user_id=app_user_id()
    )
  );
