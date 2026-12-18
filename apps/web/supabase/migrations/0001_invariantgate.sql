-- InvariantGate Supabase Postgres Schema
-- Run in Supabase SQL Editor or via `supabase db push`

CREATE TABLE IF NOT EXISTS public.entities (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  owner_handle TEXT,
  metadata_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.facts (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL,
  predicate TEXT NOT NULL,
  value TEXT NOT NULL,
  status TEXT NOT NULL,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  source_type TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  source_label TEXT NOT NULL,
  commit_hash TEXT,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  superseded_by_fact_id TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.edges (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  label TEXT,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.invariants (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL,
  category TEXT NOT NULL,
  origin TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  target_entity_id TEXT,
  rule_spec_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  learned_from TEXT,
  false_positive_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.epistemic_questions (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  pr_number INTEGER NOT NULL,
  invariant_code TEXT NOT NULL,
  unknown_fact_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  predicate TEXT NOT NULL,
  owner_handle TEXT NOT NULL,
  owner_team TEXT NOT NULL,
  question TEXT NOT NULL,
  context_summary TEXT NOT NULL,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL,
  resolved_option_id TEXT,
  resolved_by TEXT,
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.evaluations (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  pr_number INTEGER NOT NULL,
  pr_title TEXT NOT NULL,
  verdict TEXT NOT NULL,
  result_json JSONB NOT NULL,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.decisions (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  pr_number INTEGER NOT NULL,
  decision_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  summary TEXT NOT NULL,
  fact_id TEXT,
  invariant_code TEXT,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reviewer_config (
  id TEXT PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  config_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security (RLS)
ALTER TABLE public.entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invariants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.epistemic_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviewer_config ENABLE ROW LEVEL SECURITY;

-- Policies: authenticated users can read/write their own rows (or shared rows with user_id IS NULL)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'entities','facts','edges','invariants',
    'epistemic_questions','evaluations','decisions','reviewer_config'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_auth_policy', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (user_id IS NULL OR user_id = (SELECT auth.uid())) WITH CHECK (user_id IS NULL OR user_id = (SELECT auth.uid()))',
      tbl || '_auth_policy',
      tbl
    );
  END LOOP;
END $$;
