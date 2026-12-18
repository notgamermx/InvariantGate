-- Enforce per-user tenant isolation on all D1 user-data tables
ALTER TABLE entities ADD COLUMN user_id TEXT;
ALTER TABLE facts ADD COLUMN user_id TEXT;
ALTER TABLE edges ADD COLUMN user_id TEXT;
ALTER TABLE epistemic_questions ADD COLUMN user_id TEXT;
ALTER TABLE evaluations ADD COLUMN user_id TEXT;
ALTER TABLE decisions ADD COLUMN user_id TEXT;
ALTER TABLE reviewer_config ADD COLUMN user_id TEXT;

-- Remove legacy unowned rows so no prior shared test PRs are visible to other visitors
DELETE FROM evaluations WHERE user_id IS NULL;
DELETE FROM epistemic_questions WHERE user_id IS NULL;
DELETE FROM decisions WHERE user_id IS NULL;
DELETE FROM facts WHERE user_id IS NULL;
DELETE FROM edges WHERE user_id IS NULL;
DELETE FROM entities WHERE user_id IS NULL;
DELETE FROM reviewer_config WHERE user_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_evaluations_user ON evaluations(user_id, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_entities_user ON entities(user_id);
CREATE INDEX IF NOT EXISTS idx_facts_user ON facts(user_id, entity_id);
