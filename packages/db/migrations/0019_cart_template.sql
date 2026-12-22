-- P4-WP2, the cart's page (storefront §9): until base theme 1.5.0 the default `cart` template was
-- empty, so every store installed before has a cart page without a section. Those receive the
-- section new stores get. A cart template with any section is a merchant's and stays as it is.
-- Row-level security is forced and the migrator does not bypass it, so each store is set in turn.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
DO $$
DECLARE
  store record;
BEGIN
  FOR store IN SELECT id FROM platform.stores LOOP
    PERFORM set_config('app.store_id', store.id::text, true);
    UPDATE tenant.theme_templates AS t
       SET document = '{"schemaVersion": 1, "sections": {"cart": {"type": "main-cart"}}, "order": ["cart"]}'::jsonb,
           version = t.version + 1,
           updated_at = now()
      FROM tenant.theme_instances AS i
      JOIN platform.themes AS th ON th.id = i.theme_id AND th.slug = 'base'
     WHERE i.store_id = store.id
       AND t.store_id = i.store_id
       AND t.theme_instance_id = i.id
       AND t.key = 'cart'
       AND t.document -> 'sections' = '{}'::jsonb;
  END LOOP;
  PERFORM set_config('app.store_id', '', true);
END
$$;
