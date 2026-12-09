-- Beaker v2, pass 1: one goal finds 10 to 15 real people, the student ticks
-- who to write to, and Beaker drafts all of them at once.
--
-- What changes here:
--   * outreach_finds: one search pass for a goal and the candidates it kept.
--     The backend's ledger: students read their own rows and write none.
--   * outreach_contacts.find_id: the find a card was drafted from, so the page
--     can rebuild a batch (its review queue) after a reload.
--   * outreach_contacts.address_kind: whether the verified address is the
--     person's own ('person') or an organisation's published team inbox
--     ('inbox'), shown on the card and in the send confirm.
--   * Beaker's budgets are now find, draft, send and send_total (registry.py).
--     The rows for the old try and search units stay in agent_usage, unused.
--     Open tries from before are closed here (see the end), so the new backend
--     never gives back a unit of a kind those tries did not spend.
--
-- Idempotent: CREATE ... IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, and DROP
-- POLICY IF EXISTS before CREATE POLICY, so it can be run again safely.
--
-- Apply with: supabase db query --linked -f supabase/migrations/20261209_beaker_v2.sql
-- then check information_schema.tables for outreach_finds, information_schema
-- .columns for outreach_contacts.find_id / address_kind, and
-- information_schema.column_privileges that authenticated has no INSERT or
-- UPDATE on either column. Apply BEFORE deploying the backend that writes them.


-- ── outreach_finds: what each search pass found ───────────────────────────────
-- status:
--   searching  spent, the search is running
--   ready      candidates saved, waiting on the student's picks
--   drafting   a batch of drafts is running (or ran and some picks are left)
--   done       a batch finished with at least one draft
--   refunded   the search failed or kept fewer than three people; the unit went back
--   failed     the search could not be finished and the unit could not go back
-- candidates: [{index, kind, name, title, organization, org_domain, why,
-- source_url, source_title, suggest, suggest_reason, purpose_hint}], every URL
-- one the search returned (app/nodes/agents/outreach/discover.py), capped.
-- picks: the candidate indexes of the batch running now, written with the
-- 'drafting' status and cleared when the batch settles. A batch spends one
-- draft per pick up front, so a batch cut off by a restart leaves its picks
-- here and the backend gives back the draft of each one with no card, once.
CREATE TABLE IF NOT EXISTS public.outreach_finds (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'searching'
                  CHECK (status IN ('searching', 'ready', 'drafting', 'done', 'refunded', 'failed')),
  goal          TEXT NOT NULL CHECK (char_length(goal) BETWEEN 8 AND 300),
  purpose_hint  TEXT NULL
                  CHECK (purpose_hint IS NULL OR purpose_hint IN ('research', 'informational', 'internship', 'mentorship')),
  candidates    JSONB NOT NULL DEFAULT '[]'::jsonb
                  CHECK (jsonb_typeof(candidates) = 'array' AND octet_length(candidates::text) <= 60000),
  picks         JSONB NOT NULL DEFAULT '[]'::jsonb
                  CHECK (jsonb_typeof(picks) = 'array' AND jsonb_array_length(picks) <= 10),
  quest_task_id UUID NULL REFERENCES public.quest_tasks(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outreach_finds_user_idx ON public.outreach_finds (user_id, created_at DESC);

ALTER TABLE public.outreach_finds ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "users read own outreach_finds" ON public.outreach_finds;
CREATE POLICY "users read own outreach_finds" ON public.outreach_finds
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
REVOKE ALL ON public.outreach_finds FROM anon, authenticated;
GRANT SELECT ON public.outreach_finds TO authenticated;
GRANT ALL ON public.outreach_finds TO service_role;


-- ── outreach_contacts: the find a card came from, and whose address it is ─────
-- Backend-only: outreach_contacts has no table-level INSERT or UPDATE for
-- authenticated, only column grants on named columns (20260930_agents_outreach
-- .sql; checked 2026-12-09 in information_schema.column_privileges), so these
-- new columns are not student-writable. Students can read them (table-level
-- SELECT), which the board and the review queue need. The DO block at the end
-- refuses to finish if that ever stops being true.
ALTER TABLE public.outreach_contacts
  ADD COLUMN IF NOT EXISTS find_id UUID NULL REFERENCES public.outreach_finds(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS address_kind TEXT NULL
    CHECK (address_kind IS NULL OR address_kind IN ('person', 'inbox'));
CREATE INDEX IF NOT EXISTS outreach_contacts_find_idx ON public.outreach_contacts (user_id, find_id);


-- ── Tries from before ─────────────────────────────────────────────────────────
-- An open try was spent from the old "try" budget, which no longer exists. The
-- new backend gives a named-person try back as a "draft", so an old one closed
-- by it would hand out a draft that was never spent. Close them here instead,
-- without a refund (the try budget is gone, so there is nothing to give back).
-- A question card such a try saved stays on the board, as a card to contact.
UPDATE public.outreach_tries
   SET status = 'refunded', pending_question = NULL, updated_at = now()
 WHERE status = 'open';


-- Refuse to finish if a student could write find_id or address_kind: a later
-- table-level grant would otherwise make them student-writable silently.
DO $$
DECLARE
  c TEXT;
  r NAME;
BEGIN
  FOREACH c IN ARRAY ARRAY['find_id', 'address_kind'] LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated']::NAME[] LOOP
      IF has_column_privilege(r, 'public.outreach_contacts', c, 'INSERT')
         OR has_column_privilege(r, 'public.outreach_contacts', c, 'UPDATE') THEN
        RAISE EXCEPTION 'outreach_contacts.% is writable by %', c, r;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated']::NAME[] LOOP
    IF has_table_privilege(r, 'public.outreach_finds', 'INSERT')
       OR has_table_privilege(r, 'public.outreach_finds', 'UPDATE')
       OR has_table_privilege(r, 'public.outreach_finds', 'DELETE') THEN
      RAISE EXCEPTION 'outreach_finds is writable by %', r;
    END IF;
  END LOOP;
END
$$;

-- The backend writes these through PostgREST: make sure it sees them.
NOTIFY pgrst, 'reload schema';
