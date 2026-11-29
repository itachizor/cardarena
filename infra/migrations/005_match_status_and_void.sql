-- CardArena Phase 2 Hardening — Migration 005: Match status, void reasons, and participant forfeiture tracking.
-- Idempotent and safe on both empty databases and existing databases with historical match rows.

ALTER TABLE matches
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'in_progress';

ALTER TABLE matches
  ADD COLUMN IF NOT EXISTS void_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'matches_status_check'
      AND conrelid = 'matches'::regclass
  ) THEN
    ALTER TABLE matches
      ADD CONSTRAINT matches_status_check
      CHECK (status IN ('in_progress', 'completed', 'void', 'abandoned'));
  END IF;
END $$;

-- Backfill existing historical matches deterministically without altering completed match outcomes.
UPDATE matches
SET status = CASE
  WHEN ended_at IS NOT NULL AND winner_team IS NOT NULL THEN 'completed'
  WHEN ended_at IS NOT NULL AND winner_team IS NULL THEN 'void'
  ELSE 'in_progress'
END,
void_reason = CASE
  WHEN ended_at IS NOT NULL AND winner_team IS NULL AND void_reason IS NULL THEN 'legacy_incomplete'
  ELSE void_reason
END
WHERE status = 'in_progress' AND ended_at IS NOT NULL;

ALTER TABLE match_participants
  ADD COLUMN IF NOT EXISTS forfeited BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_matches_status_ended
  ON matches (status, ended_at DESC);

CREATE INDEX IF NOT EXISTS idx_matches_game_status_ended
  ON matches (game, status, ended_at DESC);
