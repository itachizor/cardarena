-- CardArena Phase 2 Hardening — Migration 006: Covering and partial indexes for leaderboard and user stats queries.
-- Idempotent and safe on empty or populated databases.

CREATE INDEX IF NOT EXISTS idx_matches_completed_id
  ON matches (id)
  WHERE status = 'completed' AND ended_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_matches_completed_game_id
  ON matches (game, id)
  WHERE status = 'completed' AND ended_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_participants_match_user_won
  ON match_participants (match_id, user_id, won);

CREATE INDEX IF NOT EXISTS idx_participants_user_match_won
  ON match_participants (user_id, match_id, won);
