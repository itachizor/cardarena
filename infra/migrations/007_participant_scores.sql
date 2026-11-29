-- CardArena Phase 2 Hardening — Migration 007: Per-participant match scores and safe historical backfill.
-- Idempotent and safe on empty or populated databases; never fabricates unrecoverable scores.

ALTER TABLE match_participants
  ADD COLUMN IF NOT EXISTS score INTEGER;

-- 1. Recover per-seat or per-team scores from existing match.completed event payloads when available.
UPDATE match_participants mp
SET score = CASE
  WHEN m.game IN ('hokm', 'spades', 'bridge')
       AND jsonb_typeof(me.payload->'scores') = 'array'
       AND jsonb_array_length(me.payload->'scores') >= 2
       AND (me.payload->'scores'->>(mp.team)) ~ '^-?[0-9]+(\.[0-9]+)?$'
    THEN ROUND((me.payload->'scores'->>(mp.team))::numeric)::integer
  WHEN jsonb_typeof(me.payload->'scores') = 'array'
       AND jsonb_array_length(me.payload->'scores') > mp.seat
       AND (me.payload->'scores'->>(mp.seat)) ~ '^-?[0-9]+(\.[0-9]+)?$'
    THEN ROUND((me.payload->'scores'->>(mp.seat))::numeric)::integer
  ELSE mp.score
END
FROM matches m
JOIN match_events me ON me.match_id = m.id AND me.type = 'match.completed'
WHERE mp.match_id = m.id
  AND mp.score IS NULL;

-- 2. For completed 2-team matches without event payload arrays, backfill from matches.score_team0 / score_team1.
UPDATE match_participants mp
SET score = CASE WHEN mp.team = 0 THEN m.score_team0 ELSE m.score_team1 END
FROM matches m
WHERE mp.match_id = m.id
  AND mp.score IS NULL
  AND m.status = 'completed'
  AND m.game IN ('hokm', 'spades', 'bridge');
