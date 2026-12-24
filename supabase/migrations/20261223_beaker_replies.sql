-- Beaker replies (v3, phase 2): from a reply to an outcome.
--
-- When someone writes back, the student pastes the reply into Beaker. Code
-- screens it for red flags, a small model reads its kind and dates, and Beaker
-- drafts what the student owes back (a thank-you, the CV, times for a call, a
-- note to the person they were pointed to). Each thing owed is a task on the
-- board's "To do" zone; a finished card records how it ended.
--
-- What changes here:
--   * outreach_replies: the replies a student pasted, each with the kind the
--     model read, the red flags the code found (and where in the text it found
--     them), and the dates and promises
--     read from it. Another adult's words: the student reads and deletes their
--     own; only the backend writes them. Deleted with the card.
--   * outreach_tasks: what the student owes, by when, and Beaker's draft of it.
--     The student may change its status, its date, its words and its
--     attachment choice; the backend writes the rest.
--   * outreach_contacts: how it ended (outcome, the student's to set), whether
--     a reply raised a red flag (flagged), the meeting's date (the student's),
--     the card that pointed to this one (referred_by), and when the last reply
--     was pasted (last_reply_at). Only outcome and meeting_on are the
--     student's to write.
--   * outreach_sends.kind: 'reply' for a message sent in the thread after a
--     reply (it is neither a first email nor one of the two follow-ups). The
--     CHECK is replaced by a larger one.
--
-- Additive and idempotent: safe to run again, and safe to apply BEFORE the new
-- backend is deployed (the old one neither reads nor writes any of this, and
-- the replaced CHECK only allows more).
--
-- Apply with: supabase db query --linked -f supabase/migrations/20261223_beaker_replies.sql
-- then check information_schema for the tables and columns, and run
-- supabase/tests/outreach_replies_guard.sql (it ends in ROLLBACK).


-- ── outreach_contacts: outcome, flagged, meeting_on, referred_by, last_reply_at ─
ALTER TABLE public.outreach_contacts
  ADD COLUMN IF NOT EXISTS outcome TEXT NULL
    CHECK (outcome IS NULL OR outcome IN ('conversation', 'referral', 'shadow', 'remote_task', 'placement',
                                          'program', 'declined', 'no_reply', 'went_quiet', 'flagged')),
  ADD COLUMN IF NOT EXISTS flagged BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS meeting_on DATE NULL,
  ADD COLUMN IF NOT EXISTS referred_by UUID NULL REFERENCES public.outreach_contacts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_reply_at TIMESTAMPTZ NULL;
CREATE INDEX IF NOT EXISTS outreach_contacts_referred_idx ON public.outreach_contacts (referred_by)
  WHERE referred_by IS NOT NULL;
-- The student sets how it ended and the meeting's day on their own cards (the
-- existing column grants, plus these two).
GRANT UPDATE (outcome, meeting_on) ON public.outreach_contacts TO authenticated;


-- ── outreach_sends: a message in the thread after a reply ─────────────────────
-- The kind CHECK was written inline, so its name is looked up rather than
-- assumed: every CHECK on that one column goes, and the larger one takes its
-- place. The unique first-email indexes are on kind = 'first' only, so a
-- 'reply' row never counts as a first email.
DO $$
DECLARE
  v_name NAME;
BEGIN
  FOR v_name IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'public.outreach_sends'::regclass AND c.contype = 'c'
       AND c.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                              WHERE a.attrelid = 'public.outreach_sends'::regclass AND a.attname = 'kind')]
  LOOP
    EXECUTE format('ALTER TABLE public.outreach_sends DROP CONSTRAINT %I', v_name);
  END LOOP;
END
$$;
ALTER TABLE public.outreach_sends
  ADD CONSTRAINT outreach_sends_kind_check CHECK (kind IN ('first', 'followup', 'reply'));


-- ── outreach_replies: what they wrote back ────────────────────────────────────
-- body: the reply as the student pasted it (another adult's words). Never
--   logged, never sent to memory, analytics or chat.
-- kind: what the model read it as (the student may change it); NULL when the
--   read failed.
-- red_flags: the kinds the code screen found, before any model saw the text.
-- flag_marks: where the screen found each of them, [{kind, start, end}] as
--   character offsets into body, so the page can mark the words. Numbers and
--   kinds only, never text. At most one per flag kind; [] when the code found
--   nothing (a flag only the model raised has no marks).
-- safety: a flag was raised, by the code or the model, or the model gave no
--   answer on it (a missing answer counts as raised).
-- went_ahead: the student tapped "Draft anyway" past the warning.
-- read: {summary, dates [{text, on}], promises [..], named {name, email} | null,
--   deadline, return_on}; every date checked, every address seen in the text.
-- status: read (ready), failed (the model's read did not come back; the
--   student can still pick a kind), drafted (Beaker drafted what is owed).
CREATE TABLE IF NOT EXISTS public.outreach_replies (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id  UUID NOT NULL REFERENCES public.outreach_contacts(id) ON DELETE CASCADE,
  body        TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  kind        TEXT NULL CHECK (kind IS NULL OR kind IN ('yes_call', 'yes_visit', 'send_cv', 'referral', 'not_now',
                                                        'no_room', 'program', 'question', 'out_of_office', 'other')),
  red_flags   JSONB NOT NULL DEFAULT '[]'::jsonb
                CHECK (jsonb_typeof(red_flags) = 'array' AND jsonb_array_length(red_flags) <= 6
                       AND red_flags <@ '["secrecy", "private_channel", "money", "ride", "alone", "personal_info"]'::jsonb),
  flag_marks  JSONB NOT NULL DEFAULT '[]'::jsonb
                CHECK (CASE WHEN jsonb_typeof(flag_marks) = 'array'
                            THEN jsonb_array_length(flag_marks) <= 6 AND octet_length(flag_marks::text) < 1000
                            ELSE false END),
  safety      BOOLEAN NOT NULL DEFAULT false,
  went_ahead  BOOLEAN NOT NULL DEFAULT false,
  read        JSONB NOT NULL DEFAULT '{}'::jsonb
                CHECK (jsonb_typeof(read) = 'object' AND octet_length(read::text) <= 4000),
  status      TEXT NOT NULL DEFAULT 'read' CHECK (status IN ('read', 'failed', 'drafted')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- flag_marks came after the table was first written: a database that already
-- has the table gets the column here (the same definition as above).
ALTER TABLE public.outreach_replies
  ADD COLUMN IF NOT EXISTS flag_marks JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (CASE WHEN jsonb_typeof(flag_marks) = 'array'
                THEN jsonb_array_length(flag_marks) <= 6 AND octet_length(flag_marks::text) < 1000
                ELSE false END);
CREATE INDEX IF NOT EXISTS outreach_replies_contact_idx ON public.outreach_replies (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS outreach_replies_user_idx ON public.outreach_replies (user_id, created_at DESC);

ALTER TABLE public.outreach_replies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "users read own outreach_replies" ON public.outreach_replies;
CREATE POLICY "users read own outreach_replies" ON public.outreach_replies
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
DROP POLICY IF EXISTS "users delete own outreach_replies" ON public.outreach_replies;
CREATE POLICY "users delete own outreach_replies" ON public.outreach_replies
  FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);
REVOKE ALL ON public.outreach_replies FROM anon, authenticated;
GRANT SELECT, DELETE ON public.outreach_replies TO authenticated;
GRANT ALL ON public.outreach_replies TO service_role;


-- ── outreach_tasks: what the student owes ─────────────────────────────────────
-- kind: thank_you, send_cv, schedule (times for a call or visit), referral
--   (the email to the person they were pointed to), write_again (on the day
--   the reply named), apply (a program's deadline), answer (their question),
--   check_in (one short note after ten quiet days).
-- contact_id: the card the task is on. A referral's task is on the new card,
--   which is to_contact_id too: the email goes there, with cc the first
--   person. Deleting either card takes the task with it.
-- reply_id: the reply it came from (kept as NULL when the reply is deleted).
-- subject, body: Beaker's draft, the student's to edit. attach: none, the
--   Portfolio's résumé (portfolio) or a PDF of their own (own, never stored).
CREATE TABLE IF NOT EXISTS public.outreach_tasks (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id     UUID NOT NULL REFERENCES public.outreach_contacts(id) ON DELETE CASCADE,
  reply_id       UUID NULL REFERENCES public.outreach_replies(id) ON DELETE SET NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('thank_you', 'send_cv', 'schedule', 'referral', 'write_again',
                                               'apply', 'answer', 'check_in')),
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
  due_on         DATE NOT NULL,
  subject        TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),
  body           TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  attach         TEXT NOT NULL DEFAULT 'none' CHECK (attach IN ('none', 'portfolio', 'own')),
  cc             TEXT NULL CHECK (cc IS NULL OR char_length(cc) BETWEEN 3 AND 254),
  to_contact_id  UUID NULL REFERENCES public.outreach_contacts(id) ON DELETE CASCADE,
  redrafts_used  INT NOT NULL DEFAULT 0 CHECK (redrafts_used >= 0),
  sent_at        TIMESTAMPTZ NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outreach_tasks_user_idx ON public.outreach_tasks (user_id, status, due_on);
CREATE INDEX IF NOT EXISTS outreach_tasks_contact_idx ON public.outreach_tasks (contact_id);
CREATE INDEX IF NOT EXISTS outreach_tasks_to_contact_idx ON public.outreach_tasks (to_contact_id)
  WHERE to_contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS outreach_tasks_reply_idx ON public.outreach_tasks (reply_id) WHERE reply_id IS NOT NULL;

-- updated_at follows every change, the student's included (they hold no grant on it).
CREATE OR REPLACE FUNCTION public.outreach_tasks_touch() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS outreach_tasks_touch ON public.outreach_tasks;
CREATE TRIGGER outreach_tasks_touch BEFORE UPDATE ON public.outreach_tasks
  FOR EACH ROW EXECUTE FUNCTION public.outreach_tasks_touch();
REVOKE ALL ON FUNCTION public.outreach_tasks_touch() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.outreach_tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "users read own outreach_tasks" ON public.outreach_tasks;
CREATE POLICY "users read own outreach_tasks" ON public.outreach_tasks
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
DROP POLICY IF EXISTS "users update own outreach_tasks" ON public.outreach_tasks;
CREATE POLICY "users update own outreach_tasks" ON public.outreach_tasks
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);
REVOKE ALL ON public.outreach_tasks FROM anon, authenticated;
GRANT SELECT ON public.outreach_tasks TO authenticated;
GRANT UPDATE (status, due_on, subject, body, attach) ON public.outreach_tasks TO authenticated;
GRANT ALL ON public.outreach_tasks TO service_role;


-- Refuse to finish if a student could write what is the backend's: a later
-- table-level grant would otherwise open it silently.
DO $$
DECLARE
  c TEXT;
  p TEXT;
  r NAME;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated']::NAME[] LOOP
    FOREACH c IN ARRAY ARRAY['flagged', 'referred_by', 'last_reply_at'] LOOP
      IF has_column_privilege(r, 'public.outreach_contacts', c, 'INSERT')
         OR has_column_privilege(r, 'public.outreach_contacts', c, 'UPDATE') THEN
        RAISE EXCEPTION 'outreach_contacts.% is writable by %', c, r;
      END IF;
    END LOOP;
    FOREACH p IN ARRAY ARRAY['INSERT', 'UPDATE', 'TRUNCATE'] LOOP
      IF has_table_privilege(r, 'public.outreach_replies', p) THEN
        RAISE EXCEPTION 'outreach_replies is open to % by %', p, r;
      END IF;
    END LOOP;
    FOREACH p IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(r, 'public.outreach_tasks', p) THEN
        RAISE EXCEPTION 'outreach_tasks is open to % by %', p, r;
      END IF;
    END LOOP;
    IF has_any_column_privilege(r, 'public.outreach_replies', 'INSERT')
       OR has_any_column_privilege(r, 'public.outreach_replies', 'UPDATE')
       OR has_any_column_privilege(r, 'public.outreach_tasks', 'INSERT') THEN
      RAISE EXCEPTION 'a column of outreach_replies or outreach_tasks is writable by %', r;
    END IF;
    FOREACH c IN ARRAY ARRAY['id', 'user_id', 'contact_id', 'reply_id', 'kind', 'cc', 'to_contact_id',
                             'redrafts_used', 'sent_at', 'created_at', 'updated_at'] LOOP
      IF has_column_privilege(r, 'public.outreach_tasks', c, 'UPDATE') THEN
        RAISE EXCEPTION 'outreach_tasks.% is writable by %', c, r;
      END IF;
    END LOOP;
  END LOOP;
  IF has_table_privilege('anon', 'public.outreach_replies', 'SELECT')
     OR has_table_privilege('anon', 'public.outreach_replies', 'DELETE')
     OR has_table_privilege('anon', 'public.outreach_tasks', 'SELECT') THEN
    RAISE EXCEPTION 'outreach_replies or outreach_tasks is open to anon';
  END IF;
END
$$;

-- The backend reads and writes these through PostgREST: make sure it sees them.
NOTIFY pgrst, 'reload schema';
