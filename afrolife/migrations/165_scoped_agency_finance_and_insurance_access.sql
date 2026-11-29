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
    OR (
      app_role()='super_admin'
      AND app_is_platform_tenant_scoped()
      AND app_can_access_agent(agent_id)
    )
  );

CREATE OR REPLACE FUNCTION enqueue_scoped_agency_commission_accounting_event(
  event_source_event_id uuid,
  event_source_entity_id text,
  event_payload jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=public,pg_temp
SET row_security=off AS $$
DECLARE
  commission_id uuid;
BEGIN
  IF NOT app_is_platform_tenant_scoped()
    OR app_role() <> 'super_admin'
    OR event_source_entity_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR NOT app_can_access_agent(event_source_entity_id::uuid)
    OR app_user_id() IS NULL
    OR nullif(event_payload->>'maker_id','') IS DISTINCT FROM app_user_id()::text
    OR nullif(event_payload->>'checker_id','') IS NULL
    OR event_payload->>'maker_id' IS NOT DISTINCT FROM event_payload->>'checker_id'
    OR event_payload->>'source_event_id' IS DISTINCT FROM event_source_event_id::text
    OR event_payload->>'source_entity_id' IS DISTINCT FROM event_source_entity_id
    OR coalesce(event_payload->>'source_reference' ~
      '^agency-commission-payment:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false) IS NOT TRUE
    OR jsonb_typeof(event_payload->'lines') IS DISTINCT FROM 'array'
  THEN
    RAISE EXCEPTION 'Agency commission accounting event is outside the authorized tenant context'
      USING ERRCODE='42501';
  END IF;

  commission_id := substring(
    event_payload->>'source_reference'
    FROM '^agency-commission-payment:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
  )::uuid;

  IF NOT EXISTS (
    SELECT 1 FROM commission_events commission
    WHERE commission.id=commission_id
      AND commission.agent_id=event_source_entity_id::uuid
      AND commission.status='approved'
      AND commission.approved_by::text=event_payload->>'checker_id'
  ) THEN
    RAISE EXCEPTION 'Agency commission accounting event does not match an approved commission'
      USING ERRCODE='42501';
  END IF;

  INSERT INTO accounting_event_outbox(source_event_id,source_entity_id,payload)
  VALUES(event_source_event_id,event_source_entity_id,event_payload)
  ON CONFLICT(source_event_id) DO NOTHING;
END
$$;

REVOKE ALL ON FUNCTION enqueue_scoped_agency_commission_accounting_event(uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_scoped_agency_commission_accounting_event(uuid,text,jsonb) TO "{{role}}";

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

CREATE OR REPLACE FUNCTION insurance_agent_referral_display(target_referral_id uuid)
RETURNS TABLE(customer_legal_name text, customer_phone text, assigned_agent_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp
SET row_security=off AS $$
  SELECT customer.legal_name,customer.phone,assigned_agent.legal_name
  FROM insurance_agent_referrals referral
  JOIN users customer ON customer.id=referral.user_id
  LEFT JOIN users assigned_agent ON assigned_agent.id=referral.assigned_agent_id
  WHERE referral.id=target_referral_id
    AND insurance_agent_can_view_referral_events(referral.id)
$$;

REVOKE ALL ON FUNCTION insurance_agent_referral_display(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insurance_agent_referral_display(uuid) TO "{{role}}";
