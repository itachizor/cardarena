-- Free claimable avatar plus the starter set: registration grants only the free
-- card back and table theme (the equipped defaults). Everything else, including
-- this free avatar, is claimed deliberately via POST /api/shop/claim.
INSERT INTO cosmetics_catalog (id, sku, category, name_en, name_fa, description_en, description_fa, price_coins, enabled) VALUES
  ('avatar_rookie', 'avatar.rookie', 'avatar', 'Rookie crest', 'نشان تازه‌کار', 'A free crest for every new player.', 'نشانی رایگان برای هر بازیکن تازه.', 0, TRUE)
ON CONFLICT (id) DO NOTHING;
