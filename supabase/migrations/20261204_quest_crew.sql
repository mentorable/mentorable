-- Quest crew, pass 1: the advisor panel beside the Quest map, a day's task
-- done with an agent, and the check-in pre-filled from what happened there.
--
-- Nothing here completes a task, awards XP or moves the streak. Those still
-- only change through quest_complete_task, which the student's own check-in
-- calls. These columns let the panel change an open task, let a task open an
-- agent page already filled in, and let the backend find the agent's rows a
-- task started.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS, and DROP CONSTRAINT IF EXISTS before
-- each ADD CONSTRAINT, so it can be run again safely.

-- ── chat_sessions.quest_id ────────────────────────────────────────────────────
-- A conversation started in the Quest panel is tagged with its quest, so the
-- panel can list "This quest" and /chat can show a small Quest label. NULL for
-- every other conversation (a /chat conversation continued in the panel keeps
-- its NULL). Written by the student's page, as it already saves sessions.
--
-- Grants: chat_sessions has table-level SELECT, INSERT, UPDATE and DELETE for
-- authenticated (checked 2026-12-04 in information_schema.role_table_grants),
-- so the new column is covered with no grant here. RLS still limits each
-- student to their own rows. Pointing it at someone else's quest id reveals
-- nothing: the tag is only read back on the student's own rows.
ALTER TABLE public.chat_sessions
  ADD COLUMN IF NOT EXISTS quest_id UUID NULL REFERENCES public.quests(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS chat_sessions_quest_idx ON public.chat_sessions (user_id, quest_id);

-- ── quest_tasks: the agent a task is done with ────────────────────────────────
-- agent: which agent the task's "Do it with" button opens, or NULL for a plain
-- task. Chosen by the task model only from the agents code allows that day
-- (app/nodes/quest/crew.py eligible_agents).
-- agent_brief: what the agent's page is filled in with (Beaker {goal}, Talon
-- {lane, want}, Quill {}, Poise {mode, target, role}), cleaned in code and
-- capped at 1000 bytes.
-- swapped_at: when the Quest panel last replaced this task at the student's
-- request (NULL if never). Only an open task is ever replaced.
--
-- Written by the backend only: students read their quest_tasks rows through
-- the existing SELECT policy and have no write policy, so the new columns ride
-- on that.
ALTER TABLE public.quest_tasks
  ADD COLUMN IF NOT EXISTS agent TEXT NULL,
  ADD COLUMN IF NOT EXISTS agent_brief JSONB NULL,
  ADD COLUMN IF NOT EXISTS swapped_at TIMESTAMPTZ NULL;

ALTER TABLE public.quest_tasks DROP CONSTRAINT IF EXISTS quest_tasks_agent_check;
ALTER TABLE public.quest_tasks
  ADD CONSTRAINT quest_tasks_agent_check
  CHECK (agent IS NULL OR agent IN ('beaker', 'talon', 'quill', 'poise'));

ALTER TABLE public.quest_tasks DROP CONSTRAINT IF EXISTS quest_tasks_agent_brief_check;
ALTER TABLE public.quest_tasks
  ADD CONSTRAINT quest_tasks_agent_brief_check
  CHECK (agent_brief IS NULL
         OR (jsonb_typeof(agent_brief) = 'object' AND octet_length(agent_brief::text) <= 1000));

-- ── quest_task_id on the four agents' rows ────────────────────────────────────
-- The quest task an agent's row was started from, so the backend can read what
-- happened (GET /quest/tasks/{slot}/outcome) and pre-fill the check-in. Set by
-- the agent services only, after checking the task is the student's own, open,
-- and meant for that agent (app/nodes/quest/links.py). SET NULL if the task
-- goes, so the agent's row is never lost with it.
--
-- Backend-only: each of these tables has no table-level INSERT or UPDATE for
-- authenticated (only column grants on named columns, per their migrations),
-- so a new column is not student-writable. The DO block at the end checks it.
ALTER TABLE public.outreach_contacts
  ADD COLUMN IF NOT EXISTS quest_task_id UUID NULL REFERENCES public.quest_tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS outreach_contacts_quest_task_idx ON public.outreach_contacts (user_id, quest_task_id);

ALTER TABLE public.finder_searches
  ADD COLUMN IF NOT EXISTS quest_task_id UUID NULL REFERENCES public.quest_tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS finder_searches_quest_task_idx ON public.finder_searches (user_id, quest_task_id);

ALTER TABLE public.essays
  ADD COLUMN IF NOT EXISTS quest_task_id UUID NULL REFERENCES public.quest_tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS essays_quest_task_idx ON public.essays (user_id, quest_task_id);

ALTER TABLE public.interview_mocks
  ADD COLUMN IF NOT EXISTS quest_task_id UUID NULL REFERENCES public.quest_tasks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS interview_mocks_quest_task_idx ON public.interview_mocks (user_id, quest_task_id);

-- Refuse to finish if a student could write quest_task_id on any of the four:
-- a later table-level grant would otherwise make it student-writable silently.
DO $$
DECLARE
  t TEXT;
  r NAME;
BEGIN
  FOREACH t IN ARRAY ARRAY['outreach_contacts', 'finder_searches', 'essays', 'interview_mocks'] LOOP
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated']::NAME[] LOOP
      IF has_column_privilege(r, 'public.' || t, 'quest_task_id', 'INSERT')
         OR has_column_privilege(r, 'public.' || t, 'quest_task_id', 'UPDATE') THEN
        RAISE EXCEPTION 'quest_task_id on % is writable by %', t, r;
      END IF;
    END LOOP;
  END LOOP;
END
$$;
