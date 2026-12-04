-- Quest crew, pass 2: the project log's notes and links, the panel's nudges,
-- and the milestone wrap-up.
--
-- The log itself is assembled on read from rows that already exist
-- (check-ins, agent outcomes, finished milestones), so only what the student
-- adds needs a table: quest_notes. quest_nudges marks that a suggestion was
-- made, so one is made at most once a day per quest and a milestone is wrapped
-- up once. quest_milestones.wrapup holds the wrap-up the panel shows.
--
-- Nothing here completes a task, awards XP or moves the streak. A nudge only
-- suggests: its buttons send a message to the panel, which changes things
-- only through its own tools and only on the student's yes.
--
-- Every write is the backend's (service role), like every other Quest table:
-- students read their own rows and have no write policy and no write grant.
--
-- Idempotent: CREATE ... IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, and
-- DROP ... IF EXISTS before each constraint and policy, so it can run again.

-- ── quest_notes: the student's own notes and links on a quest ─────────────────
-- kind 'note' is a line of text; 'link' is a URL (https only) with a label,
-- which the backend fills with the link's host when the student leaves it
-- empty. At most 100 per quest, enforced by the backend.
CREATE TABLE IF NOT EXISTS public.quest_notes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quest_id    UUID NOT NULL REFERENCES public.quests(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  text        TEXT NOT NULL,
  url         TEXT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.quest_notes DROP CONSTRAINT IF EXISTS quest_notes_kind_check;
ALTER TABLE public.quest_notes
  ADD CONSTRAINT quest_notes_kind_check CHECK (kind IN ('note', 'link'));

ALTER TABLE public.quest_notes DROP CONSTRAINT IF EXISTS quest_notes_text_check;
ALTER TABLE public.quest_notes
  ADD CONSTRAINT quest_notes_text_check CHECK (char_length(text) BETWEEN 1 AND 500);

ALTER TABLE public.quest_notes DROP CONSTRAINT IF EXISTS quest_notes_url_check;
ALTER TABLE public.quest_notes
  ADD CONSTRAINT quest_notes_url_check
  CHECK (url IS NULL OR (char_length(url) <= 2000 AND url ~ '^https://'));

ALTER TABLE public.quest_notes DROP CONSTRAINT IF EXISTS quest_notes_link_url_check;
ALTER TABLE public.quest_notes
  ADD CONSTRAINT quest_notes_link_url_check CHECK (kind = 'note' OR url IS NOT NULL);

CREATE INDEX IF NOT EXISTS quest_notes_quest_idx
  ON public.quest_notes (user_id, quest_id, created_at DESC);
-- The foreign key's own index, so deleting a quest does not scan the table.
CREATE INDEX IF NOT EXISTS quest_notes_quest_id_idx ON public.quest_notes (quest_id);

-- ── quest_nudges: one suggestion a day per quest ──────────────────────────────
-- day is the student's local date when it was made (from profiles.timezone,
-- worked out by the backend). kind is the card shown: a milestone wrap-up, or
-- a code-written stuck or behind line. milestone_id is set for a wrap-up only.
-- dismissed_at: "Not now", or an action taken; hides it for the rest of the day.
CREATE TABLE IF NOT EXISTS public.quest_nudges (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quest_id      UUID NOT NULL REFERENCES public.quests(id) ON DELETE CASCADE,
  day           DATE NOT NULL,
  kind          TEXT NOT NULL,
  milestone_id  UUID NULL REFERENCES public.quest_milestones(id) ON DELETE CASCADE,
  dismissed_at  TIMESTAMPTZ NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.quest_nudges DROP CONSTRAINT IF EXISTS quest_nudges_kind_check;
ALTER TABLE public.quest_nudges
  ADD CONSTRAINT quest_nudges_kind_check CHECK (kind IN ('wrapup', 'behind', 'missed', 'thin'));

-- A wrap-up names its milestone; nothing else does.
ALTER TABLE public.quest_nudges DROP CONSTRAINT IF EXISTS quest_nudges_milestone_check;
ALTER TABLE public.quest_nudges
  ADD CONSTRAINT quest_nudges_milestone_check
  CHECK ((kind = 'wrapup') = (milestone_id IS NOT NULL));

-- One nudge a day per quest: the backend inserts with ON CONFLICT DO NOTHING
-- and reads back whichever row won.
ALTER TABLE public.quest_nudges DROP CONSTRAINT IF EXISTS quest_nudges_quest_id_day_key;
ALTER TABLE public.quest_nudges
  ADD CONSTRAINT quest_nudges_quest_id_day_key UNIQUE (quest_id, day);

-- A milestone is wrapped up once.
CREATE UNIQUE INDEX IF NOT EXISTS quest_nudges_one_wrapup
  ON public.quest_nudges (quest_id, milestone_id) WHERE kind = 'wrapup';

CREATE INDEX IF NOT EXISTS quest_nudges_user_idx ON public.quest_nudges (user_id);
CREATE INDEX IF NOT EXISTS quest_nudges_milestone_idx ON public.quest_nudges (milestone_id);

-- ── quest_milestones.wrapup ───────────────────────────────────────────────────
-- {"summary": str, "made": [str]}: written once by the backend when the
-- milestone's wrap-up nudge is first made (Haiku from the student's own
-- check-ins, or a code-written line when the budget is spent or the model
-- fails). Students read it through the existing SELECT policy.
ALTER TABLE public.quest_milestones
  ADD COLUMN IF NOT EXISTS wrapup JSONB NULL;

ALTER TABLE public.quest_milestones DROP CONSTRAINT IF EXISTS quest_milestones_wrapup_check;
ALTER TABLE public.quest_milestones
  ADD CONSTRAINT quest_milestones_wrapup_check
  CHECK (wrapup IS NULL OR (jsonb_typeof(wrapup) = 'object' AND octet_length(wrapup::text) <= 4000));

-- ── RLS and grants: read your own rows, write nothing ─────────────────────────
ALTER TABLE public.quest_notes  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quest_nudges ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.quest_notes  FROM anon, authenticated;
REVOKE ALL ON public.quest_nudges FROM anon, authenticated;
GRANT SELECT ON public.quest_notes  TO authenticated;
GRANT SELECT ON public.quest_nudges TO authenticated;
GRANT ALL ON public.quest_notes  TO service_role;
GRANT ALL ON public.quest_nudges TO service_role;

DROP POLICY IF EXISTS "users read own quest_notes" ON public.quest_notes;
CREATE POLICY "users read own quest_notes" ON public.quest_notes
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "users read own quest_nudges" ON public.quest_nudges;
CREATE POLICY "users read own quest_nudges" ON public.quest_nudges
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

-- Refuse to finish if a student could write either table: a later default
-- grant would otherwise make them student-writable silently.
DO $$
DECLARE
  t TEXT;
  r NAME;
  p TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['quest_notes', 'quest_nudges'] LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated']::NAME[] LOOP
      FOREACH p IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
        IF has_table_privilege(r, 'public.' || t, p) THEN
          RAISE EXCEPTION '% on % is granted to %', p, t, r;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END
$$;
