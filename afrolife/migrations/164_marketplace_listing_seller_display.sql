CREATE OR REPLACE FUNCTION app_marketplace_listing_seller_name(target_listing_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=public,pg_temp
SET row_security=off AS $$
  SELECT seller.legal_name
  FROM marketplace_listings listing
  JOIN users seller ON seller.id=listing.seller_user_id
  WHERE listing.id=target_listing_id
    AND (
      (app_role()='customer' AND listing.status='published')
      OR app_is_staff()
      OR app_role()='corporate_business_manager'
      OR app_platform_tenant_has_user(listing.seller_user_id)
      OR listing.seller_user_id=app_user_id()
      OR app_can_access_agent(listing.source_agent_id)
    )
    AND (
      NOT app_is_platform_tenant_scoped()
      OR (
        app_platform_tenant_has_user(listing.seller_user_id)
        AND (listing.source_agent_id IS NULL OR app_can_access_agent(listing.source_agent_id))
      )
    )
$$;

REVOKE ALL ON FUNCTION app_marketplace_listing_seller_name(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_marketplace_listing_seller_name(uuid) TO "{{role}}";
