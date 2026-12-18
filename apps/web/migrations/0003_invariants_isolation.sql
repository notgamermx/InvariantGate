-- Scope invariants per tenant (user_id) while keeping immutable CORE defaults under '__core__'
CREATE TABLE IF NOT EXISTS invariants_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL,
  category TEXT NOT NULL,
  origin TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  target_entity_id TEXT,
  rule_spec_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  learned_from TEXT,
  false_positive_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, code)
);

INSERT OR IGNORE INTO invariants_new (
  id, user_id, code, name, description, severity, category, origin,
  active, target_entity_id, rule_spec_json, created_at, learned_from, false_positive_count
)
SELECT
  'core::' || id,
  '__core__',
  code,
  name,
  description,
  severity,
  category,
  origin,
  active,
  target_entity_id,
  rule_spec_json,
  created_at,
  learned_from,
  false_positive_count
FROM invariants
WHERE origin = 'CORE';

DROP TABLE invariants;
ALTER TABLE invariants_new RENAME TO invariants;
CREATE INDEX IF NOT EXISTS idx_invariants_user ON invariants(user_id, code);
