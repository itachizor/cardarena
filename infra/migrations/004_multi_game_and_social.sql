-- CardArena 2.0 PostgreSQL schema expansion: 10-game catalog, friendships,
-- room invitations, and additional cosmetic items. Safe to re-run.

CREATE TABLE IF NOT EXISTS game_catalog (
  id          TEXT PRIMARY KEY,
  name_en     TEXT NOT NULL,
  name_fa     TEXT NOT NULL,
  min_players INTEGER NOT NULL,
  max_players INTEGER NOT NULL,
  team_play   BOOLEAN NOT NULL DEFAULT FALSE,
  offline     BOOLEAN NOT NULL DEFAULT TRUE,
  online      BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO game_catalog (id, name_en, name_fa, min_players, max_players, team_play, offline, online, sort_order) VALUES
  ('hokm',         'Hokm',               'حکم',                4, 4, TRUE,  TRUE, TRUE,  1),
  ('pasur',        'Pasur (Four-Card)',  'پاسور (چهاربرگ)',     2, 4, FALSE, TRUE, TRUE,  2),
  ('rummy',        'Rummy',              'رامی',               2, 4, FALSE, TRUE, TRUE,  3),
  ('spades',       'Spades',             'پیک (اسپیدز)',       4, 4, TRUE,  TRUE, TRUE,  4),
  ('hearts',       'Hearts',             'دل (هارتس)',         4, 4, FALSE, TRUE, TRUE,  5),
  ('crazy-eights', 'Crazy Eights',       'هشت دیوانه',         2, 4, FALSE, TRUE, TRUE,  6),
  ('go-fish',      'Go Fish',            'گو فیش (ماهی‌گیری)',  2, 4, FALSE, TRUE, TRUE,  7),
  ('sevens',       'Sevens (Fan Tan)',   'هفت‌ها (فن‌تن)',      3, 4, FALSE, TRUE, TRUE,  8),
  ('solitaire',    'Solitaire Klondike', 'سولیتیر (کلوندایک)', 1, 1, FALSE, TRUE, FALSE, 9),
  ('blackjack',    'Blackjack (21)',     'بلک‌جک (۲۱)',        1, 4, FALSE, TRUE, TRUE,  10)
ON CONFLICT (id) DO UPDATE SET
  name_en = EXCLUDED.name_en,
  name_fa = EXCLUDED.name_fa,
  min_players = EXCLUDED.min_players,
  max_players = EXCLUDED.max_players,
  team_play = EXCLUDED.team_play,
  offline = EXCLUDED.offline,
  online = EXCLUDED.online,
  sort_order = EXCLUDED.sort_order;

CREATE TABLE IF NOT EXISTS friendships (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, friend_id),
  CHECK (user_id <> friend_id)
);
CREATE INDEX IF NOT EXISTS idx_friendships_user ON friendships(user_id);

CREATE TABLE IF NOT EXISTS room_invitations (
  id           TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_code    TEXT NOT NULL,
  game         TEXT NOT NULL DEFAULT 'hokm',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_invitations_to ON room_invitations(to_user_id, created_at DESC);

INSERT INTO cosmetics_catalog (id, sku, category, name_en, name_fa, description_en, description_fa, price_coins, enabled) VALUES
  ('cb_crimson_shah', 'cardback.crimson.shah', 'cardBack', 'Crimson Termeh', 'ترمه لاکی', 'Traditional crimson weave with gold border.', 'طرح ترمه لاکی با حاشیه طلایی.', 0, TRUE),
  ('cb_lapis_star', 'cardback.lapis.star', 'cardBack', 'Lapis Star', 'ستاره لاجوردی', 'Eight-pointed star in Persian lapis.', 'ستاره هشت‌پر به رنگ لاجورد ایرانی.', 140, TRUE),
  ('theme_royal_navy', 'theme.royal.navy', 'tableTheme', 'Imperial Navy', 'سرمه‌ای شاهانه', 'Deep navy baize with brushed-gold trim.', 'مخمل سرمه‌ای عمیق با زه طلایی.', 0, TRUE),
  ('theme_crimson_salon', 'theme.crimson.salon', 'tableTheme', 'Isfahan Salon', 'تالار اصفهان', 'Warm pomegranate felt inspired by classic tea houses.', 'مخمل اناری گرم با الهام از قهوه‌خانه‌های اصیل.', 180, TRUE),
  ('avatar_simorgh', 'avatar.simorgh', 'avatar', 'Simorgh Wing', 'پر سیمرغ', 'Mythic feather crest for fearless callers.', 'نشان پر سیمرغ برای حاکمان بی‌پروا.', 100, TRUE),
  ('frame_emerald', 'frame.emerald', 'profileFrame', 'Emerald Signet', 'نگین زمرد', 'Faceted emerald ring around your crest.', 'نگین زمرد تراش‌خورده دور نشان شما.', 0, TRUE)
ON CONFLICT (id) DO NOTHING;
