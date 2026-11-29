-- CardArena Phase 2 Hardening — Migration 008: Account lifecycle (soft-deletion / anonymization timestamp).
-- Idempotent and safe on empty or populated databases.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_active_created
  ON users (created_at ASC)
  WHERE deleted_at IS NULL;
