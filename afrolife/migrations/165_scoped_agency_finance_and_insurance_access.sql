CREATE POLICY invoices_platform_tenant_scope ON invoices FOR ALL
  USING (
    app_is_platform_tenant_scoped()
    AND EXISTS (
      SELECT 1 FROM contracts contract
      WHERE contract.id=invoices.contract_id
        AND app_can_access_agent(contract.source_agent_id)
    )
  )
  WITH CHECK (
    app_is_platform_tenant_scoped()
    AND EXISTS (
      SELECT 1 FROM contracts contract
      WHERE contract.id=invoices.contract_id
        AND app_can_access_agent(contract.source_agent_id)
    )
  );

DROP POLICY commissions_scope ON commission_events;
CREATE POLICY commissions_scope ON commission_events
  USING (app_can_access_agent(agent_id))
  WITH CHECK (
    app_is_staff()
    AND (
      NOT app_is_platform_tenant_scoped()
      OR app_can_access_agent(agent_id)
    )
  );

CREATE OR REPLACE FUNCTION insurance_agent_referral_staff_access_for(target_user uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp
SET row_security=off AS $$
  SELECT app_role()='global_admin'
    OR (
      app_role()='super_admin'
      AND (
        NOT app_is_platform_tenant_scoped()
        OR app_platform_tenant_has_user(target_user)
      )
    )
    OR insurance_ledger_has_role(ARRAY['insurance_admin','finance_manager','compliance'])
$$;

REVOKE ALL ON FUNCTION insurance_agent_referral_staff_access_for(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insurance_agent_referral_staff_access_for(uuid) TO "{{role}}";

DROP POLICY insurance_agent_referral_read ON insurance_agent_referrals;
CREATE POLICY insurance_agent_referral_read ON insurance_agent_referrals
  FOR SELECT USING (
    user_id=app_user_id()
    OR insurance_agent_referral_staff_access_for(user_id)
    OR (
      app_role() IN ('master_agent','field_agent')
      AND status <> 'customer_withdrew'
      AND assigned_agent_id IS NOT NULL
      AND app_can_access_agent(assigned_agent_id)
    )
  );

DROP POLICY insurance_agent_referral_update ON insurance_agent_referrals;
CREATE POLICY insurance_agent_referral_update ON insurance_agent_referrals
  FOR UPDATE
  USING (
    insurance_agent_referral_staff_access_for(user_id)
    OR (app_role() IN ('master_agent','field_agent') AND assigned_agent_id=app_user_id())
  )
  WITH CHECK (
    insurance_agent_referral_staff_access_for(user_id)
    OR (app_role() IN ('master_agent','field_agent') AND assigned_agent_id=app_user_id())
  );

CREATE OR REPLACE FUNCTION insurance_agent_can_view_referral_events(target_referral_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp
SET row_security=off AS $$
  SELECT EXISTS (
    SELECT 1 FROM insurance_agent_referrals referral
    WHERE referral.id=target_referral_id
      AND (
        referral.user_id=app_user_id()
        OR insurance_agent_referral_staff_access_for(referral.user_id)
        OR (
          app_role() IN ('master_agent','field_agent')
          AND referral.status <> 'customer_withdrew'
          AND referral.assigned_agent_id IS NOT NULL
          AND app_can_access_agent(referral.assigned_agent_id)
        )
      )
  )
$$;

CREATE OR REPLACE FUNCTION insurance_agent_referral_customer_contact(target_referral_id uuid)
RETURNS TABLE(legal_name text, phone text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp
SET row_security=off AS $$
  SELECT customer.legal_name,customer.phone
  FROM insurance_agent_referrals referral
  JOIN users customer ON customer.id=referral.user_id
  WHERE referral.id=target_referral_id
    AND insurance_agent_can_view_referral_events(referral.id)
$$;

REVOKE ALL ON FUNCTION insurance_agent_referral_customer_contact(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insurance_agent_referral_customer_contact(uuid) TO "{{role}}";
