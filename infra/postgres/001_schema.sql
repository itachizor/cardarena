-- CardArena 2.0 — Authoritative Consolidated PostgreSQL Schema Reference.
-- Runtime migrations are applied incrementally in order from `infra/migrations/001..004.sql`
-- and tracked in `schema_migrations`.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version    INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  avatar_id     TEXT,
  frame_id      TEXT,
  coin_balance  INTEGER NOT NULL DEFAULT 0 CHECK (coin_balance >= 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  user_agent   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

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

CREATE TABLE IF NOT EXISTS rooms (
  id           TEXT PRIMARY KEY,
  code         TEXT NOT NULL UNIQUE,
  game         TEXT NOT NULL DEFAULT 'hokm',
  host_user_id TEXT NOT NULL REFERENCES users(id),
  status       TEXT NOT NULL CHECK (status IN ('waiting', 'ready', 'playing', 'finished', 'closed')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_rooms_status ON rooms(status, updated_at);

CREATE TABLE IF NOT EXISTS matches (
  id           TEXT PRIMARY KEY,
  game         TEXT NOT NULL DEFAULT 'hokm',
  room_code    TEXT,
  winner_team  INTEGER CHECK (winner_team IN (0, 1)),
  score_team0  INTEGER NOT NULL DEFAULT 0 CHECK (score_team0 >= 0),
  score_team1  INTEGER NOT NULL DEFAULT 0 CHECK (score_team1 >= 0),
  rounds       INTEGER NOT NULL DEFAULT 0 CHECK (rounds >= 0),
  started_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at     TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_matches_ended ON matches(ended_at DESC);

CREATE TABLE IF NOT EXISTS match_participants (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id  TEXT NOT NULL REFERENCES users(id),
  seat     INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 3),
  team     INTEGER NOT NULL CHECK (team IN (0, 1)),
  won      INTEGER NOT NULL CHECK (won IN (0, 1)),
  PRIMARY KEY (match_id, seat)
);
CREATE INDEX IF NOT EXISTS idx_participants_user ON match_participants(user_id);

CREATE TABLE IF NOT EXISTS match_events (
  id         BIGSERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  type       TEXT NOT NULL,
  payload    JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, seq)
);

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

CREATE TABLE IF NOT EXISTS cosmetics_catalog (
  id             TEXT PRIMARY KEY,
  sku            TEXT NOT NULL UNIQUE,
  category       TEXT NOT NULL CHECK (category IN ('cardBack', 'tableTheme', 'avatar', 'profileFrame', 'effect')),
  name_en        TEXT NOT NULL,
  name_fa        TEXT NOT NULL,
  description_en TEXT,
  description_fa TEXT,
  price_coins    INTEGER NOT NULL CHECK (price_coins >= 0),
  enabled        BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS cosmetic_ownership (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL REFERENCES cosmetics_catalog(id),
  source      TEXT NOT NULL CHECK (source IN ('starter', 'claim', 'purchase', 'grant')),
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_cosmetic_ownership_user ON cosmetic_ownership(user_id);

CREATE TABLE IF NOT EXISTS player_equipment (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  card_back_id   TEXT REFERENCES cosmetics_catalog(id),
  table_theme_id TEXT REFERENCES cosmetics_catalog(id),
  avatar_id      TEXT REFERENCES cosmetics_catalog(id),
  frame_id       TEXT REFERENCES cosmetics_catalog(id),
  effect_id      TEXT REFERENCES cosmetics_catalog(id),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchases (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  item_id         TEXT NOT NULL REFERENCES cosmetics_catalog(id),
  provider        TEXT NOT NULL,
  provider_txn_id TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'rejected', 'refunded')),
  amount_cents    INTEGER,
  currency        TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at     TIMESTAMPTZ,
  UNIQUE (provider, provider_txn_id)
);
CREATE INDEX IF NOT EXISTS idx_purchases_user ON purchases(user_id, created_at DESC);
