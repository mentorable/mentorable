-- The LangGraph checkpoint tables were created by the old chat checkpointer
-- (removed 2026-11-18) outside a migration, so they never got RLS, and
-- Supabase's default grants left them readable and writable by anon and
-- authenticated through the public API. They hold copies of chat prompts
-- (the student's record and notes). Nothing in the app reads them now; the
-- only caller is clear_my_memories(), a SECURITY DEFINER function owned by
-- postgres (the tables' owner, so RLS does not apply to it).
--
-- RLS on with no policies, and no grants to the client roles: only the
-- service role and postgres can reach them.

ALTER TABLE public.checkpoints            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkpoint_blobs       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkpoint_writes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkpoint_migrations  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.checkpoints, public.checkpoint_blobs, public.checkpoint_writes, public.checkpoint_migrations
  FROM anon, authenticated;
