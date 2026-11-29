DROP POLICY IF EXISTS marketplace_listings_read ON marketplace_listings;
CREATE POLICY marketplace_listings_read ON marketplace_listings FOR SELECT
  USING (app_is_staff() OR app_role() = 'corporate_business_manager'
    OR app_platform_tenant_has_user(seller_user_id)
    OR seller_user_id = app_user_id() OR app_can_access_agent(source_agent_id)
    OR (app_role() = 'customer' AND status = 'published'));

DROP POLICY IF EXISTS marketplace_listings_write ON marketplace_listings;
CREATE POLICY marketplace_listings_write ON marketplace_listings FOR ALL
  USING (app_is_staff() OR app_role() = 'corporate_business_manager'
    OR app_platform_tenant_has_user(seller_user_id)
    OR seller_user_id = app_user_id() OR app_can_access_agent(source_agent_id))
  WITH CHECK (app_is_staff() OR app_role() = 'corporate_business_manager'
    OR app_platform_tenant_has_user(seller_user_id)
    OR (seller_user_id = app_user_id() AND source_agent_id IS NULL AND created_by = app_user_id())
    OR (app_role() IN ('master_agent','field_agent') AND source_agent_id = app_user_id() AND created_by = app_user_id()));

DROP POLICY IF EXISTS marketplace_media_write ON marketplace_media;
CREATE POLICY marketplace_media_write ON marketplace_media FOR ALL
  USING (EXISTS (SELECT 1 FROM marketplace_listings l WHERE l.id = listing_id
    AND (app_is_staff() OR app_role() = 'corporate_business_manager'
      OR app_platform_tenant_has_user(l.seller_user_id)
      OR l.seller_user_id = app_user_id() OR app_can_access_agent(l.source_agent_id))))
  WITH CHECK (EXISTS (SELECT 1 FROM marketplace_listings l WHERE l.id = listing_id
    AND (app_is_staff() OR app_role() = 'corporate_business_manager'
      OR app_platform_tenant_has_user(l.seller_user_id)
      OR l.seller_user_id = app_user_id() OR app_can_access_agent(l.source_agent_id))));
