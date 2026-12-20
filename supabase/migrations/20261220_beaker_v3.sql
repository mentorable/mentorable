-- Beaker v3, phase 1: up to 60 people within the student's reach, up to 50
-- drafts, one list, one "Send all", and a queue that sends them about a
-- minute apart.
--
-- What changes here:
--   * outreach_finds: what the student would ask for, their age band, whether
--     their record shows depth in this field (and the record items behind it),
--     and the formal programs the search found. Room for 60 candidates and 50
--     picks (the two CHECKs are replaced).
--   * outreach_contacts: how senior the person is (reach), their department or
--     team (unit), and what to look at before sending (flags). Backend-only.
--   * outreach_queue: the emails a student approved with "Send all", each with
--     the exact text and addresses they approved, and when it goes. The
--     backend's table: students read their own rows and write none (cancelling
--     goes through the backend).
--   * outreach_claim_sends: how the backend's sender takes the next due email
--     of each student, at most one at a time, however many backends run.
--
-- Additive and idempotent: safe to run again, and safe to apply BEFORE the new
-- backend is deployed (the old one neither reads nor writes any of this, and
-- the replaced CHECKs only allow more).
--
-- Apply with: supabase db query --linked -f supabase/migrations/20261220_beaker_v3.sql
-- then check information_schema for the columns and the table, and run
-- supabase/tests/outreach_queue_guard.sql (it ends in ROLLBACK).


-- ── outreach_finds: the ask, the age, the depth, the programs ─────────────────
-- depth: 'some' when the record shows real work in the goal's field, which
--   opens up established people; 'none' keeps to approachable ones. NULL on
--   finds from before v3.
-- depth_items: the record items behind 'some', in the record's own words.
-- programs: [{name, organization, url, why, ages, deadline}], every URL one
--   the search returned.
ALTER TABLE public.outreach_finds
  ADD COLUMN IF NOT EXISTS ask TEXT NULL
    CHECK (ask IS NULL OR ask IN ('call', 'shadow', 'research')),
  ADD COLUMN IF NOT EXISTS age_band TEXT NULL
    CHECK (age_band IS NULL OR age_band IN ('under_16', '16_17', '18_plus')),
  ADD COLUMN IF NOT EXISTS depth TEXT NULL
    CHECK (depth IS NULL OR depth IN ('none', 'some')),
  ADD COLUMN IF NOT EXISTS depth_items JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(depth_items) = 'array' AND jsonb_array_length(depth_items) <= 8
           AND octet_length(depth_items::text) <= 2000),
  ADD COLUMN IF NOT EXISTS programs JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(programs) = 'array' AND jsonb_array_length(programs) <= 6
           AND octet_length(programs::text) <= 8000);

-- The v2 caps (60,000 bytes of candidates, 10 picks) were written inline, so
-- their names are looked up rather than assumed: every CHECK on that one
-- column goes, and the larger one takes its place.
DO $$
DECLARE
  v_col  TEXT;
  v_name NAME;
BEGIN
  FOREACH v_col IN ARRAY ARRAY['candidates', 'picks'] LOOP
    FOR v_name IN
      SELECT c.conname FROM pg_constraint c
       WHERE c.conrelid = 'public.outreach_finds'::regclass AND c.contype = 'c'
         AND c.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                                WHERE a.attrelid = 'public.outreach_finds'::regclass AND a.attname = v_col)]
    LOOP
      EXECUTE format('ALTER TABLE public.outreach_finds DROP CONSTRAINT %I', v_name);
    END LOOP;
  END LOOP;
END
$$;
ALTER TABLE public.outreach_finds
  ADD CONSTRAINT outreach_finds_candidates_check
    CHECK (jsonb_typeof(candidates) = 'array' AND octet_length(candidates::text) <= 120000),
  ADD CONSTRAINT outreach_finds_picks_check
    CHECK (jsonb_typeof(picks) = 'array' AND jsonb_array_length(picks) <= 50);


-- ── outreach_contacts: reach, unit, flags ─────────────────────────────────────
-- reach 'out_of_reach' only ever sits on a named person the student asked for
-- by name (Beaker says so once and they decide); a find never keeps one.
-- flags: [{kind, reason}], kind one of no_address, team_inbox, weak_source,
-- shared_phrase, worked out when a batch of drafts settles.
-- Backend-only, like find_id: outreach_contacts has only column grants for
-- students, and the DO block at the end refuses to finish if that changes.
ALTER TABLE public.outreach_contacts
  ADD COLUMN IF NOT EXISTS reach TEXT NULL
    CHECK (reach IS NULL OR reach IN ('approachable', 'senior', 'out_of_reach')),
  ADD COLUMN IF NOT EXISTS unit TEXT NOT NULL DEFAULT '' CHECK (char_length(unit) <= 160),
  ADD COLUMN IF NOT EXISTS flags JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(flags) = 'array' AND jsonb_array_length(flags) <= 6
           AND octet_length(flags::text) <= 3000);


-- ── outreach_queue: emails approved and waiting to go ─────────────────────────
-- status:
--   queued     waiting for send_after
--   sending    claimed by a backend; outreach_sends says how far it got if that
--              backend stops here
--   sent       Gmail took it
--   failed     it did not go (or may have: code 'send_unconfirmed'), and will
--              not be tried again; message says why, for the student
--   cancelled  the student cancelled it, the person replied first, or it waited too long
--   paused     Gmail needs reconnecting (or is another address now)
-- from_email, to_email, subject and body are what the student approved: the
-- sender sends these, whatever the card says by then.
-- code on a row still 'sending' is 'cancel' when the student cancelled while
-- it was on its way: it is not tried again if this try does not go through.
CREATE TABLE IF NOT EXISTS public.outreach_queue (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id    UUID NOT NULL,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id  UUID NOT NULL REFERENCES public.outreach_contacts(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('first', 'followup')),
  from_email  TEXT NOT NULL CHECK (char_length(from_email) BETWEEN 3 AND 254),
  to_email    TEXT NOT NULL CHECK (char_length(to_email) BETWEEN 3 AND 254),
  subject     TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),
  body        TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  status      TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled', 'paused')),
  send_after  TIMESTAMPTZ NOT NULL,
  attempts    INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  code        TEXT NULL CHECK (code IS NULL OR char_length(code) <= 60),
  message     TEXT NULL CHECK (message IS NULL OR char_length(message) <= 300),
  claimed_at  TIMESTAMPTZ NULL,
  settled_at  TIMESTAMPTZ NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One live row per card and kind, ever: a second "Send all" cannot queue the
-- same email twice, whatever the backend checked first.
CREATE UNIQUE INDEX IF NOT EXISTS outreach_queue_live_key
  ON public.outreach_queue (contact_id, kind) WHERE status IN ('queued', 'sending', 'paused');
CREATE INDEX IF NOT EXISTS outreach_queue_user_idx ON public.outreach_queue (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS outreach_queue_due_idx ON public.outreach_queue (send_after) WHERE status = 'queued';
-- Deleting a card looks its rows up here (the live index holds only some of them).
CREATE INDEX IF NOT EXISTS outreach_queue_contact_idx ON public.outreach_queue (contact_id);

ALTER TABLE public.outreach_queue ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "users read own outreach_queue" ON public.outreach_queue;
CREATE POLICY "users read own outreach_queue" ON public.outreach_queue
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
REVOKE ALL ON public.outreach_queue FROM anon, authenticated;
GRANT SELECT ON public.outreach_queue TO authenticated;
GRANT ALL ON public.outreach_queue TO service_role;


-- ── outreach_claim_sends: the next email of each student, once ────────────────
-- For each student with a due email: their earliest, unless one of theirs is on
-- its way already or one settled less than p_min_gap seconds ago. Claimed rows
-- come back as 'sending' with one more attempt counted.
--
-- One claimer at a time (the advisory lock, held to the end of this call's own
-- transaction): two callers at once could each see a student with nothing on
-- its way and take two different rows of theirs. The other caller gets nothing
-- and asks again at its next poll. The UPDATE takes its snapshot after the
-- lock, so it sees everything the last claimer did. SKIP LOCKED leaves a row
-- the student is cancelling at this moment to the cancel.
CREATE OR REPLACE FUNCTION public.outreach_claim_sends(p_min_gap INT, p_limit INT)
RETURNS SETOF public.outreach_queue
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtext('public.outreach_claim_sends')) THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT DISTINCT ON (q.user_id) q.id, q.send_after
      FROM public.outreach_queue q
     WHERE q.status = 'queued'
       AND q.send_after <= now()
       AND NOT EXISTS (
         SELECT 1 FROM public.outreach_queue o
          WHERE o.user_id = q.user_id
            AND (o.status = 'sending'
                 OR (o.status IN ('sent', 'failed')
                     AND o.settled_at > now() - make_interval(secs => greatest(coalesce(p_min_gap, 0), 0)))))
     ORDER BY q.user_id, q.send_after, q.created_at, q.id
  ), taken AS (
    SELECT q.id
      FROM public.outreach_queue q
      JOIN due ON due.id = q.id
     WHERE q.status = 'queued'
     ORDER BY due.send_after
     LIMIT greatest(coalesce(p_limit, 0), 0)
       FOR UPDATE OF q SKIP LOCKED
  )
  UPDATE public.outreach_queue q
     SET status = 'sending', claimed_at = now(), attempts = q.attempts + 1, code = NULL, message = NULL
    FROM taken
   WHERE q.id = taken.id
  RETURNING q.*;
END;
$$;
REVOKE ALL ON FUNCTION public.outreach_claim_sends(INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_claim_sends(INT, INT) TO service_role;


-- Refuse to finish if a student could write the new columns or the queue, or
-- claim an email: a later table-level grant would otherwise open them silently.
DO $$
DECLARE
  c TEXT;
  p TEXT;
  r NAME;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated']::NAME[] LOOP
    FOREACH c IN ARRAY ARRAY['reach', 'unit', 'flags'] LOOP
      IF has_column_privilege(r, 'public.outreach_contacts', c, 'INSERT')
         OR has_column_privilege(r, 'public.outreach_contacts', c, 'UPDATE') THEN
        RAISE EXCEPTION 'outreach_contacts.% is writable by %', c, r;
      END IF;
    END LOOP;
    FOREACH p IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(r, 'public.outreach_queue', p) THEN
        RAISE EXCEPTION 'outreach_queue is open to % by %', p, r;
      END IF;
      IF has_table_privilege(r, 'public.outreach_finds', p) THEN
        RAISE EXCEPTION 'outreach_finds is open to % by %', p, r;
      END IF;
    END LOOP;
    IF has_any_column_privilege(r, 'public.outreach_queue', 'INSERT')
       OR has_any_column_privilege(r, 'public.outreach_queue', 'UPDATE') THEN
      RAISE EXCEPTION 'a column of outreach_queue is writable by %', r;
    END IF;
    IF has_function_privilege(r, 'public.outreach_claim_sends(integer, integer)', 'EXECUTE') THEN
      RAISE EXCEPTION 'outreach_claim_sends can be called by %', r;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.outreach_queue', 'SELECT') THEN
    RAISE EXCEPTION 'outreach_queue is readable by anon';
  END IF;
END
$$;

-- The backend reads and writes these through PostgREST: make sure it sees them.
NOTIFY pgrst, 'reload schema';
