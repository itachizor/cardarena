-- Starter and cosmetic catalog. Free (price 0) items can be claimed once by any
-- authenticated player through POST /api/shop/claim. Paid items require a
-- verified store purchase, which is not configured in this build.
INSERT INTO cosmetics_catalog (id, sku, category, name_en, name_fa, description_en, description_fa, price_coins, enabled) VALUES
  ('cb_classic_teal', 'cardback.classic.teal', 'cardBack', 'Emerald weave', 'بافت زمردی', 'The classic CardArena card back.', 'پشت کارت کلاسیک کارت‌آرِنا.', 0, TRUE),
  ('cb_midnight', 'cardback.midnight', 'cardBack', 'Midnight filigree', 'اسلیمی نیمه‌شب', 'Deep navy with gold filigree.', 'سرمه‌ای عمیق با اسلیمی طلایی.', 120, TRUE),
  ('theme_classic', 'theme.classic', 'tableTheme', 'Emerald felt', 'مخمل زمردی', 'The original green table.', 'میز سبز اصلی.', 0, TRUE),
  ('theme_noir', 'theme.noir', 'tableTheme', 'Midnight noir', 'شب سیاه', 'A quieter, darker table.', 'میز تیره‌تر و آرام‌تر.', 200, TRUE),
  ('avatar_lion', 'avatar.lion', 'avatar', 'Lion crest', 'نشان شیر', 'A crest for patient players.', 'نشانی برای بازیکن‌های صبور.', 80, TRUE),
  ('avatar_rose', 'avatar.rose', 'avatar', 'Rose of Shiraz', 'گل شیراز', 'For players who lead with hearts.', 'برای کسانی که با دل بازی می‌کنند.', 80, TRUE),
  ('frame_brass', 'frame.brass', 'profileFrame', 'Brass ring', 'حلقه برنجی', 'A warm brass frame for your profile.', 'قابی برنجی و گرم برای پروفایل.', 60, TRUE),
  ('effect_spark', 'effect.spark', 'effect', 'Table spark', 'جرقه میز', 'A subtle flourish when you win a trick.', 'جلوه‌ای ملایم هنگام بردن دست.', 150, TRUE)
ON CONFLICT (id) DO NOTHING;
