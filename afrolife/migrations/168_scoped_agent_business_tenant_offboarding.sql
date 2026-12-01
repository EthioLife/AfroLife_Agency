CREATE OR REPLACE FUNCTION limit_business_tenant_super_admin_updates() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  -- Bind the exception to the offboarding trigger and an active tenant assignment.
  lifecycle_suspension boolean;
BEGIN
  IF current_setting('app.role',true)='super_admin' THEN
    lifecycle_suspension :=
      NEW.id IS NOT DISTINCT FROM OLD.id
      AND NEW.tenant_key IS NOT DISTINCT FROM OLD.tenant_key
      AND NEW.display_name IS NOT DISTINCT FROM OLD.display_name
      AND NEW.tenant_type IS NOT DISTINCT FROM OLD.tenant_type
      AND NEW.owner_user_id IS NOT DISTINCT FROM OLD.owner_user_id
      AND NEW.status='suspended'
      AND OLD.status IN ('onboarding','active')
      AND NEW.config_version IS NOT DISTINCT FROM OLD.config_version
      AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
      AND NEW.platform_tenant_id IS NOT DISTINCT FROM OLD.platform_tenant_id
      AND EXISTS (
        SELECT 1
        FROM users owner
        WHERE owner.id=NEW.owner_user_id
          AND owner.active=false
          AND (
            (owner.role='master_agent' AND NEW.tenant_type='agent_network')
            OR (owner.role='super_admin' AND NEW.tenant_type='super_admin_tenant')
          )
      )
      AND app_platform_tenant_id() IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM platform_tenant_users member
        JOIN platform_tenant_admins assigned ON assigned.tenant_id=member.tenant_id
        WHERE member.tenant_id=app_platform_tenant_id()
          AND member.user_id=NEW.owner_user_id
          AND member.status='active'
          AND assigned.user_id=app_user_id()
      );

    IF (
      NEW.id IS DISTINCT FROM OLD.id OR
      NEW.tenant_key IS DISTINCT FROM OLD.tenant_key OR
      NEW.display_name IS DISTINCT FROM OLD.display_name OR
      NEW.tenant_type IS DISTINCT FROM OLD.tenant_type OR
      NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id OR
      (NEW.status IS DISTINCT FROM OLD.status AND NOT lifecycle_suspension) OR
      NEW.config_version IS DISTINCT FROM OLD.config_version OR
      NEW.created_at IS DISTINCT FROM OLD.created_at OR
      (NEW.platform_tenant_id IS NOT NULL AND NEW.platform_tenant_id IS DISTINCT FROM OLD.platform_tenant_id AND NOT EXISTS (
        SELECT 1 FROM platform_tenant_admins a
        WHERE a.tenant_id=NEW.platform_tenant_id AND a.user_id=app_user_id()
      ))
    ) THEN
      RAISE EXCEPTION 'Super Admins may only link an entity to an assigned platform tenant';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
