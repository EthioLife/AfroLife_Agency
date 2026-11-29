DROP POLICY IF EXISTS platform_tenant_scope ON marketplace_listings;
DROP POLICY IF EXISTS marketplace_listings_platform_tenant_scope ON marketplace_listings;
CREATE POLICY marketplace_listings_platform_tenant_scope ON marketplace_listings AS RESTRICTIVE FOR ALL
  USING (NOT app_is_platform_tenant_scoped()
    OR (app_platform_tenant_has_user(seller_user_id)
      AND (source_agent_id IS NULL OR app_can_access_agent(source_agent_id))))
  WITH CHECK (NOT app_is_platform_tenant_scoped()
    OR (app_platform_tenant_has_user(seller_user_id)
      AND (source_agent_id IS NULL OR app_can_access_agent(source_agent_id))));
