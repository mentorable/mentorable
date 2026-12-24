-- The outreach replies guard test. Proves, against the real database, what
-- 20261223_beaker_replies.sql promises: a pasted reply (another adult's words)
-- is read and deleted only by the student who pasted it and written only by the
-- backend (where its flags were found, flag_marks, included); a task is read by
-- its student, who may change only its status, its date, its words and its
-- attachment choice; on a card the student may set only
-- how it ended and the meeting's day of the new columns; every CHECK holds; a
-- reply in the thread is never mistaken for a first email; and deleting a card,
-- a reply or the account takes with it, or lets go of, exactly what it should.
--
-- Run it after the migration is applied:
--   supabase db query --linked -f supabase/tests/outreach_replies_guard.sql
--
-- One transaction that ends in ROLLBACK: the accounts, cards, replies and tasks
-- it makes (addresses at guard.mentorable.invalid) never exist outside it, and
-- nothing is sent. Every check raises "GUARD FAILED: <what>" the moment it is
-- wrong, which stops the run and undoes everything; the last row says how many
-- passed.

BEGIN;

-- ── Helpers (in the session's temporary schema, gone with the transaction) ────

CREATE FUNCTION pg_temp.u(p_who TEXT) RETURNS UUID LANGUAGE sql IMMUTABLE AS $$
  SELECT ('9a11d300-0000-4000-8000-' || lpad(to_hex(array_position(
    ARRAY['s1', 's2', 's3'], p_who)), 12, '0'))::uuid
$$;

CREATE FUNCTION pg_temp.be(p_who TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_who = 'admin' THEN
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('role', 'postgres', true);
  ELSIF p_who = 'anon' THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    PERFORM set_config('role', 'anon', true);
  ELSIF p_who = 'service' THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    PERFORM set_config('role', 'service_role', true);
  ELSE
    IF pg_temp.u(p_who) IS NULL THEN
      RAISE EXCEPTION 'GUARD FAILED: the test has no person called %', p_who;
    END IF;
    PERFORM set_config('request.jwt.claims',
                       json_build_object('sub', pg_temp.u(p_who), 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.put(p_key TEXT, p_value TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('replies_guard.' || p_key, p_value, true);
END;
$$;
CREATE FUNCTION pg_temp.get(p_key TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT current_setting('replies_guard.' || p_key, true)
$$;

CREATE FUNCTION pg_temp.pass(p_name TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('replies_guard.passed',
                     (coalesce(nullif(current_setting('replies_guard.passed', true), ''), '0')::int + 1)::text,
                     true);
END;
$$;

CREATE FUNCTION pg_temp.ok(p_name TEXT, p_cond BOOLEAN) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN
    RAISE EXCEPTION 'GUARD FAILED: %', p_name;
  END IF;
  PERFORM pg_temp.pass(p_name);
END;
$$;

-- The statement must be refused for lack of permission (a grant, not a rule).
CREATE FUNCTION pg_temp.denied(p_name TEXT, p_sql TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_message TEXT;
  v_state   TEXT;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    IF v_state = '42501' THEN
      PERFORM pg_temp.pass(p_name);
      RETURN;
    END IF;
    RAISE EXCEPTION 'GUARD FAILED: % (wanted permission denied, got "%" [%])', p_name, v_message, v_state;
  END;
  RAISE EXCEPTION 'GUARD FAILED: % (wanted permission denied, but it went through)', p_name;
END;
$$;

-- The statement must break a constraint: this SQLSTATE, and when p_which is
-- given, this constraint (or, for a NOT NULL, this column).
CREATE FUNCTION pg_temp.violates(p_name TEXT, p_sql TEXT, p_state TEXT, p_which TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  v_message    TEXT;
  v_state      TEXT;
  v_constraint TEXT;
  v_column     TEXT;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE,
                            v_constraint = CONSTRAINT_NAME, v_column = COLUMN_NAME;
    IF v_state = p_state AND (p_which IS NULL OR p_which IN (v_constraint, v_column)) THEN
      PERFORM pg_temp.pass(p_name);
      RETURN;
    END IF;
    RAISE EXCEPTION 'GUARD FAILED: % (wanted % on %, got "%" [%] on %/%)',
      p_name, p_state, coalesce(p_which, 'any'), v_message, v_state, v_constraint, v_column;
  END;
  RAISE EXCEPTION 'GUARD FAILED: % (wanted % on %, but it went through)', p_name, p_state, coalesce(p_which, 'any');
END;
$$;

CREATE FUNCTION pg_temp.accepts(p_name TEXT, p_sql TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_message TEXT;
  v_state   TEXT;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    RAISE EXCEPTION 'GUARD FAILED: % (wanted it to go through, got "%" [%])', p_name, v_message, v_state;
  END;
  PERFORM pg_temp.pass(p_name);
END;
$$;

-- How many rows a statement touched (an RLS policy hides rows rather than refusing).
CREATE FUNCTION pg_temp.touched(p_sql TEXT) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE
  v_n BIGINT;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- A card, written the way the backend does. Returns its id.
CREATE FUNCTION pg_temp.card(p_who TEXT, p_email TEXT DEFAULT NULL) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID := gen_random_uuid();
BEGIN
  INSERT INTO public.outreach_contacts (id, user_id, name, stage, created_by, email)
  VALUES (v_id, pg_temp.u(p_who), 'Guard Person', 'heard_back', 'agent', p_email);
  RETURN v_id;
END;
$$;

-- A reply on a card, from a valid row with some fields changed.
CREATE FUNCTION pg_temp.reply(p_who TEXT, p_card UUID, p_set JSONB DEFAULT '{}'::jsonb) RETURNS UUID
LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID := gen_random_uuid();
BEGIN
  INSERT INTO public.outreach_replies
  SELECT * FROM jsonb_populate_record(NULL::public.outreach_replies,
    jsonb_build_object('id', v_id, 'user_id', pg_temp.u(p_who), 'contact_id', p_card,
                       'body', 'Guard reply: happy to chat.', 'kind', 'yes_call', 'red_flags', '[]'::jsonb,
                       'flag_marks', '[]'::jsonb, 'safety', false, 'went_ahead', false, 'read', '{}'::jsonb, 'status', 'read',
                       'created_at', now()) || p_set);
  RETURN v_id;
END;
$$;

-- A task on a card, from a valid row with some fields changed.
CREATE FUNCTION pg_temp.task(p_who TEXT, p_card UUID, p_set JSONB DEFAULT '{}'::jsonb) RETURNS UUID
LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID := gen_random_uuid();
BEGIN
  INSERT INTO public.outreach_tasks
  SELECT * FROM jsonb_populate_record(NULL::public.outreach_tasks,
    jsonb_build_object('id', v_id, 'user_id', pg_temp.u(p_who), 'contact_id', p_card, 'kind', 'thank_you',
                       'status', 'open', 'due_on', current_date + 1, 'subject', 'Re: Guard', 'body', 'Thank you.',
                       'attach', 'none', 'redrafts_used', 0, 'created_at', now(), 'updated_at', now()) || p_set);
  RETURN v_id;
END;
$$;


-- ── 0. Setup: three accounts ──────────────────────────────────────────────────
SELECT pg_temp.put('passed', '0');

DO $$
BEGIN
  IF to_regclass('public.outreach_replies') IS NULL OR to_regclass('public.outreach_tasks') IS NULL THEN
    RAISE EXCEPTION 'GUARD FAILED: the replies tables do not exist; apply 20261223_beaker_replies.sql first';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u
              WHERE u.email LIKE 'replies-%@guard.mentorable.invalid'
                 OR u.id::text LIKE '9a11d300-0000-4000-8000-%') THEN
    RAISE EXCEPTION 'GUARD FAILED: the test accounts already exist; nothing was changed';
  END IF;
END;
$$;

INSERT INTO auth.users
  (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
   raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new,
   email_change)
SELECT pg_temp.u(w), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'replies-' || w || '@guard.mentorable.invalid', '', now(),
       '{"provider": "email", "providers": ["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', ''
  FROM unnest(ARRAY['s1', 's2', 's3']) AS w;

DO $$ BEGIN PERFORM pg_temp.ok('the three test accounts exist',
  (SELECT count(*) FROM auth.users u WHERE u.id::text LIKE '9a11d300-0000-4000-8000-%') = 3); END; $$;


-- ── 1. Shape: RLS, policies, grants, keys, the trigger ───────────────────────
DO $$
DECLARE
  v_priv TEXT;
  v_col  TEXT;
BEGIN
  PERFORM pg_temp.ok('RLS is on for replies and tasks',
    (SELECT bool_and(c.relrowsecurity) FROM pg_class c
      WHERE c.oid IN ('public.outreach_replies'::regclass, 'public.outreach_tasks'::regclass)));
  PERFORM pg_temp.ok('replies have two policies, SELECT and DELETE, for the signed-in role on their own rows',
    (SELECT count(*) = 2 AND array_agg(p.cmd ORDER BY p.cmd) = ARRAY['DELETE', 'SELECT']
            AND bool_and(p.roles = ARRAY['authenticated']::name[] AND p.qual LIKE '%SELECT auth.uid()%'
                         AND p.qual LIKE '%user_id%')
       FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'outreach_replies'));
  PERFORM pg_temp.ok('tasks have two policies, SELECT and UPDATE, keyed on the student, the update checked too',
    (SELECT count(*) = 2 AND array_agg(p.cmd ORDER BY p.cmd) = ARRAY['SELECT', 'UPDATE']
            AND bool_and(p.roles = ARRAY['authenticated']::name[] AND p.qual LIKE '%SELECT auth.uid()%')
            AND bool_and(p.cmd <> 'UPDATE' OR p.with_check LIKE '%SELECT auth.uid()%')
       FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'outreach_tasks'));

  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
    PERFORM pg_temp.ok('anon holds no ' || v_priv || ' on replies or tasks',
      NOT has_table_privilege('anon', 'public.outreach_replies', v_priv)
      AND NOT has_table_privilege('anon', 'public.outreach_tasks', v_priv));
    PERFORM pg_temp.ok('a student holds ' || v_priv || ' on replies only if it is SELECT or DELETE',
      has_table_privilege('authenticated', 'public.outreach_replies', v_priv) = (v_priv IN ('SELECT', 'DELETE')));
    PERFORM pg_temp.ok('a student holds ' || v_priv || ' on tasks only if it is SELECT',
      has_table_privilege('authenticated', 'public.outreach_tasks', v_priv) = (v_priv = 'SELECT'));
  END LOOP;
  PERFORM pg_temp.ok('no column of replies is writable by a student or anon',
    NOT has_any_column_privilege('authenticated', 'public.outreach_replies', 'INSERT')
    AND NOT has_any_column_privilege('authenticated', 'public.outreach_replies', 'UPDATE')
    AND NOT has_any_column_privilege('anon', 'public.outreach_replies', 'UPDATE'));
  PERFORM pg_temp.ok('no column of tasks can be inserted by a student',
    NOT has_any_column_privilege('authenticated', 'public.outreach_tasks', 'INSERT'));
  FOR v_col IN SELECT a.attname FROM pg_attribute a
                WHERE a.attrelid = 'public.outreach_tasks'::regclass AND a.attnum > 0 AND NOT a.attisdropped LOOP
    PERFORM pg_temp.ok('a student ' || CASE WHEN v_col IN ('status', 'due_on', 'subject', 'body', 'attach')
                                            THEN 'may' ELSE 'may not' END || ' update outreach_tasks.' || v_col,
      has_column_privilege('authenticated', 'public.outreach_tasks', v_col, 'UPDATE')
        = (v_col IN ('status', 'due_on', 'subject', 'body', 'attach')));
  END LOOP;
  FOREACH v_col IN ARRAY ARRAY['outcome', 'meeting_on'] LOOP
    PERFORM pg_temp.ok('a student may set outreach_contacts.' || v_col || ', and insert it on no card',
      has_column_privilege('authenticated', 'public.outreach_contacts', v_col, 'UPDATE')
      AND NOT has_column_privilege('authenticated', 'public.outreach_contacts', v_col, 'INSERT')
      AND NOT has_column_privilege('anon', 'public.outreach_contacts', v_col, 'UPDATE'));
  END LOOP;
  FOREACH v_col IN ARRAY ARRAY['flagged', 'referred_by', 'last_reply_at'] LOOP
    PERFORM pg_temp.ok('a student can read outreach_contacts.' || v_col || ' and not write it',
      has_column_privilege('authenticated', 'public.outreach_contacts', v_col, 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.outreach_contacts', v_col, 'INSERT')
      AND NOT has_column_privilege('authenticated', 'public.outreach_contacts', v_col, 'UPDATE'));
  END LOOP;
  PERFORM pg_temp.ok('a student keeps the column grants they had on their own cards',
    has_column_privilege('authenticated', 'public.outreach_contacts', 'body', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.outreach_contacts', 'stage', 'UPDATE')
    AND NOT has_column_privilege('authenticated', 'public.outreach_contacts', 'reach', 'UPDATE'));
  PERFORM pg_temp.ok('the backend (service role) can read and write both tables',
    has_table_privilege('service_role', 'public.outreach_replies', 'INSERT')
    AND has_table_privilege('service_role', 'public.outreach_replies', 'DELETE')
    AND has_table_privilege('service_role', 'public.outreach_tasks', 'INSERT')
    AND has_table_privilege('service_role', 'public.outreach_tasks', 'UPDATE'));

  PERFORM pg_temp.ok('a reply goes with its card and its account',
    (SELECT count(*) FROM pg_constraint c
      WHERE c.conrelid = 'public.outreach_replies'::regclass AND c.contype = 'f' AND c.confdeltype = 'c'
        AND c.confrelid IN ('auth.users'::regclass, 'public.outreach_contacts'::regclass)) = 2);
  PERFORM pg_temp.ok('a task goes with its card, its referral card and its account, and outlives its reply',
    (SELECT count(*) FILTER (WHERE c.confdeltype = 'c') = 3
            AND count(*) FILTER (WHERE c.confdeltype = 'n' AND c.confrelid = 'public.outreach_replies'::regclass) = 1
       FROM pg_constraint c WHERE c.conrelid = 'public.outreach_tasks'::regclass AND c.contype = 'f'));
  PERFORM pg_temp.ok('a referred card lets go of the card that referred it',
    EXISTS (SELECT 1 FROM pg_constraint c
             WHERE c.conrelid = 'public.outreach_contacts'::regclass AND c.contype = 'f' AND c.confdeltype = 'n'
               AND c.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                                      WHERE a.attrelid = 'public.outreach_contacts'::regclass
                                        AND a.attname = 'referred_by')]));
  PERFORM pg_temp.ok('the task list has its index',
    EXISTS (SELECT 1 FROM pg_indexes i WHERE i.schemaname = 'public' AND i.indexname = 'outreach_tasks_user_idx'
               AND i.indexdef LIKE '%(user_id, status, due_on)%'));
  PERFORM pg_temp.ok('the touch trigger is on the tasks, with an empty search_path, and nobody may call it',
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.outreach_tasks'::regclass
               AND t.tgname = 'outreach_tasks_touch' AND NOT t.tgisinternal)
    AND (SELECT EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s WHERE s IN ('search_path=', 'search_path=""'))
           FROM pg_proc p WHERE p.oid = 'public.outreach_tasks_touch()'::regprocedure)
    AND NOT has_function_privilege('authenticated', 'public.outreach_tasks_touch()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.outreach_tasks_touch()', 'EXECUTE'));
  PERFORM pg_temp.ok('outreach_replies.flag_marks is JSONB, NOT NULL, [] by default, with exactly one CHECK',
    EXISTS (SELECT 1 FROM information_schema.columns c
             WHERE c.table_schema = 'public' AND c.table_name = 'outreach_replies' AND c.column_name = 'flag_marks'
               AND c.data_type = 'jsonb' AND c.is_nullable = 'NO' AND c.column_default LIKE '''[]''::jsonb%')
    AND (SELECT count(*) = 1 FROM pg_constraint c
          WHERE c.conrelid = 'public.outreach_replies'::regclass AND c.contype = 'c'
            AND c.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                                   WHERE a.attrelid = 'public.outreach_replies'::regclass
                                     AND a.attname = 'flag_marks')]));
  PERFORM pg_temp.ok('outreach_sends has exactly one CHECK on kind, and it allows reply',
    (SELECT count(*) = 1 AND bool_and(pg_get_constraintdef(c.oid) LIKE '%reply%')
       FROM pg_constraint c
      WHERE c.conrelid = 'public.outreach_sends'::regclass AND c.contype = 'c'
        AND c.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                               WHERE a.attrelid = 'public.outreach_sends'::regclass AND a.attname = 'kind')]));
END;
$$;


-- ── 2. Every CHECK refuses a bad value, as the backend would write it ────────
SELECT pg_temp.be('service');
DO $$
DECLARE
  v_card UUID := pg_temp.card('s3', 'prof@guard.mentorable.invalid');
  v_rep  UUID;
  v_task UUID;
  v_marks JSONB;
BEGIN
  v_rep := pg_temp.reply('s3', v_card);
  PERFORM pg_temp.ok('a reply written the plain way has no flags, a read of {}, and status read',
    (SELECT r.red_flags = '[]'::jsonb AND r.read = '{}'::jsonb AND r.status = 'read' AND NOT r.went_ahead
       FROM public.outreach_replies r WHERE r.id = v_rep));
  PERFORM pg_temp.ok('a card written the old way has no outcome, is not flagged, and has no reply yet',
    (SELECT c.outcome IS NULL AND c.flagged = false AND c.meeting_on IS NULL AND c.referred_by IS NULL
            AND c.last_reply_at IS NULL FROM public.outreach_contacts c WHERE c.id = v_card));

  PERFORM pg_temp.violates('a reply cannot be empty',
    format($q$SELECT pg_temp.reply('s3', %L, '{"body": ""}')$q$, v_card), '23514', 'outreach_replies_body_check');
  PERFORM pg_temp.accepts('a reply of 8,000 characters is fine',
    format($q$SELECT pg_temp.reply('s3', %L, %L)$q$, v_card, jsonb_build_object('body', repeat('r', 8000))));
  PERFORM pg_temp.violates('a reply stops at 8,000 characters',
    format($q$SELECT pg_temp.reply('s3', %L, %L)$q$, v_card, jsonb_build_object('body', repeat('r', 8001))),
    '23514', 'outreach_replies_body_check');
  PERFORM pg_temp.accepts('every reply kind is fine, and none',
    format($q$SELECT pg_temp.reply('s3', %L, jsonb_build_object('kind', k)) FROM unnest(ARRAY['yes_call', 'yes_visit',
             'send_cv', 'referral', 'not_now', 'no_room', 'program', 'question', 'out_of_office', 'other', NULL]) AS k$q$,
           v_card));
  PERFORM pg_temp.violates('kind must be one of the ten',
    format($q$SELECT pg_temp.reply('s3', %L, '{"kind": "lunch"}')$q$, v_card), '23514', 'outreach_replies_kind_check');
  PERFORM pg_temp.accepts('all six flag kinds are fine',
    format($q$SELECT pg_temp.reply('s3', %L, '{"red_flags": ["secrecy", "private_channel", "money", "ride", "alone", "personal_info"]}')$q$, v_card));
  PERFORM pg_temp.violates('a flag must be one of the six',
    format($q$SELECT pg_temp.reply('s3', %L, '{"red_flags": ["creepy"]}')$q$, v_card), '23514', NULL);
  PERFORM pg_temp.violates('a flag must be a word, not a number',
    format($q$SELECT pg_temp.reply('s3', %L, '{"red_flags": [1]}')$q$, v_card), '23514', NULL);
  PERFORM pg_temp.violates('flags stop at six',
    format($q$SELECT pg_temp.reply('s3', %L, '{"red_flags": ["money", "money", "money", "money", "money", "money", "money"]}')$q$, v_card),
    '23514', NULL);
  PERFORM pg_temp.violates('flags must be a list',
    format($q$SELECT pg_temp.reply('s3', %L, '{"red_flags": {"money": true}}')$q$, v_card), '23514', NULL);
  PERFORM pg_temp.ok('a reply written without marks has none',
    (SELECT r.flag_marks = '[]'::jsonb FROM public.outreach_replies r WHERE r.id = v_rep));
  INSERT INTO public.outreach_replies (user_id, contact_id, body)
    VALUES (pg_temp.u('s3'), v_card, 'Guard reply without marks.') RETURNING flag_marks INTO v_marks;
  PERFORM pg_temp.ok('flag_marks defaults to [] when an insert leaves it out', v_marks = '[]'::jsonb);
  PERFORM pg_temp.accepts('six marks are fine',
    format($q$SELECT pg_temp.reply('s3', %L, %L)$q$, v_card, jsonb_build_object('flag_marks',
      (SELECT jsonb_agg(jsonb_build_object('kind', k, 'start', i * 10, 'end', i * 10 + 5))
         FROM unnest(ARRAY['secrecy', 'private_channel', 'money', 'ride', 'alone', 'personal_info'])
              WITH ORDINALITY AS x(k, i)))));
  PERFORM pg_temp.violates('marks stop at six',
    format($q$SELECT pg_temp.reply('s3', %L, %L)$q$, v_card, jsonb_build_object('flag_marks',
      (SELECT jsonb_agg(jsonb_build_object('kind', 'money', 'start', i, 'end', i + 1)) FROM generate_series(1, 7) i))),
    '23514', 'outreach_replies_flag_marks_check');
  PERFORM pg_temp.violates('marks must be a list, not an object',
    format($q$SELECT pg_temp.reply('s3', %L, '{"flag_marks": {"kind": "money", "start": 0, "end": 3}}')$q$, v_card),
    '23514', 'outreach_replies_flag_marks_check');
  PERFORM pg_temp.violates('marks must be a list, not a string',
    format($q$SELECT pg_temp.reply('s3', %L, '{"flag_marks": "money"}')$q$, v_card),
    '23514', 'outreach_replies_flag_marks_check');
  PERFORM pg_temp.violates('marks stay under 1,000 bytes',
    format($q$SELECT pg_temp.reply('s3', %L, %L)$q$, v_card,
           jsonb_build_object('flag_marks', jsonb_build_array(jsonb_build_object('kind', repeat('m', 1000))))),
    '23514', 'outreach_replies_flag_marks_check');
  PERFORM pg_temp.violates('marks cannot be null',
    format($q$SELECT pg_temp.reply('s3', %L, '{"flag_marks": null}')$q$, v_card), '23502', 'flag_marks');
  PERFORM pg_temp.violates('the read must be an object',
    format($q$SELECT pg_temp.reply('s3', %L, '{"read": []}')$q$, v_card), '23514', NULL);
  PERFORM pg_temp.violates('the read stops at 4,000 bytes',
    format($q$SELECT pg_temp.reply('s3', %L, %L)$q$, v_card,
           jsonb_build_object('read', jsonb_build_object('summary', repeat('s', 4000)))), '23514', NULL);
  PERFORM pg_temp.violates('status must be read, failed or drafted',
    format($q$SELECT pg_temp.reply('s3', %L, '{"status": "sent"}')$q$, v_card), '23514', 'outreach_replies_status_check');
  PERFORM pg_temp.violates('a reply needs a real card',
    $q$SELECT pg_temp.reply('s3', '11111111-2222-4333-8444-555555555555')$q$, '23503', NULL);

  v_task := pg_temp.task('s3', v_card, jsonb_build_object('reply_id', v_rep));
  PERFORM pg_temp.ok('a task written the plain way is open, attaches nothing and has used no redrafts',
    (SELECT t.status = 'open' AND t.attach = 'none' AND t.redrafts_used = 0 AND t.sent_at IS NULL AND t.cc IS NULL
       FROM public.outreach_tasks t WHERE t.id = v_task));
  PERFORM pg_temp.accepts('every task kind is fine',
    format($q$SELECT pg_temp.task('s3', %L, jsonb_build_object('kind', k)) FROM unnest(ARRAY['thank_you', 'send_cv',
             'schedule', 'referral', 'write_again', 'apply', 'answer', 'check_in']) AS k$q$, v_card));
  PERFORM pg_temp.violates('a task kind must be one of the eight',
    format($q$SELECT pg_temp.task('s3', %L, '{"kind": "lunch"}')$q$, v_card), '23514', 'outreach_tasks_kind_check');
  PERFORM pg_temp.violates('a task status must be open, done or dismissed',
    format($q$SELECT pg_temp.task('s3', %L, '{"status": "later"}')$q$, v_card), '23514', 'outreach_tasks_status_check');
  PERFORM pg_temp.violates('a task needs a due date',
    format($q$SELECT pg_temp.task('s3', %L, '{"due_on": null}')$q$, v_card), '23502', 'due_on');
  PERFORM pg_temp.violates('an attachment must be none, portfolio or own',
    format($q$SELECT pg_temp.task('s3', %L, '{"attach": "zip"}')$q$, v_card), '23514', 'outreach_tasks_attach_check');
  PERFORM pg_temp.violates('a subject stops at 200 characters',
    format($q$SELECT pg_temp.task('s3', %L, %L)$q$, v_card, jsonb_build_object('subject', repeat('s', 201))),
    '23514', 'outreach_tasks_subject_check');
  PERFORM pg_temp.violates('a body stops at 4,000 characters',
    format($q$SELECT pg_temp.task('s3', %L, %L)$q$, v_card, jsonb_build_object('body', repeat('b', 4001))),
    '23514', 'outreach_tasks_body_check');
  PERFORM pg_temp.violates('a copy line is at least 3 characters',
    format($q$SELECT pg_temp.task('s3', %L, '{"cc": "ab"}')$q$, v_card), '23514', 'outreach_tasks_cc_check');
  PERFORM pg_temp.violates('redrafts cannot be negative',
    format($q$SELECT pg_temp.task('s3', %L, '{"redrafts_used": -1}')$q$, v_card), '23514',
    'outreach_tasks_redrafts_used_check');
  PERFORM pg_temp.violates('a task needs a real reply when it names one',
    format($q$SELECT pg_temp.task('s3', %L, '{"reply_id": "11111111-2222-4333-8444-555555555555"}')$q$, v_card),
    '23503', NULL);

  PERFORM pg_temp.accepts('every outcome is fine on a card',
    format($q$UPDATE public.outreach_contacts SET outcome = o FROM unnest(ARRAY['conversation', 'referral', 'shadow',
             'remote_task', 'placement', 'program', 'declined', 'no_reply', 'went_quiet', 'flagged']) AS o WHERE id = %L$q$,
           v_card));
  PERFORM pg_temp.violates('an outcome must be one of the ten',
    format($q$UPDATE public.outreach_contacts SET outcome = 'great' WHERE id = %L$q$, v_card), '23514', NULL);

  -- A reply in the thread is not a first email: it never counts against the one-first-email rule.
  INSERT INTO public.outreach_sends (user_id, contact_id, to_email, to_key, from_email, kind, status)
  VALUES (pg_temp.u('s3'), v_card, 'prof@guard.mentorable.invalid', 'prof@guard.mentorable.invalid',
          'guard@guard.mentorable.invalid', 'reply', 'sent');
  PERFORM pg_temp.accepts('a second reply to the same person is fine',
    format($q$INSERT INTO public.outreach_sends (user_id, contact_id, to_email, to_key, from_email, kind, status)
              VALUES (%L, %L, 'prof@guard.mentorable.invalid', 'prof@guard.mentorable.invalid',
                      'guard@guard.mentorable.invalid', 'reply', 'sent')$q$, pg_temp.u('s3'), v_card));
  PERFORM pg_temp.accepts('and a first email to them after it is still the first',
    format($q$INSERT INTO public.outreach_sends (user_id, contact_id, to_email, to_key, from_email, kind, status)
              VALUES (%L, %L, 'prof@guard.mentorable.invalid', 'prof@guard.mentorable.invalid',
                      'guard@guard.mentorable.invalid', 'first', 'sent')$q$, pg_temp.u('s3'), v_card));
  PERFORM pg_temp.violates('a second first email to them is still refused',
    format($q$INSERT INTO public.outreach_sends (user_id, contact_id, to_email, to_key, from_email, kind, status)
              VALUES (%L, %L, 'prof@guard.mentorable.invalid', 'prof@guard.mentorable.invalid',
                      'guard@guard.mentorable.invalid', 'first', 'sent')$q$, pg_temp.u('s3'), v_card),
    '23505', NULL);
  PERFORM pg_temp.violates('a send kind must be first, followup or reply',
    format($q$INSERT INTO public.outreach_sends (user_id, contact_id, to_email, kind) VALUES (%L, %L, 'a@b.co', 'third')$q$,
           pg_temp.u('s3'), v_card), '23514', 'outreach_sends_kind_check');
END;
$$;


-- ── 3. A student reads, edits and deletes only what is theirs to ─────────────
DO $$
BEGIN
  PERFORM pg_temp.put('s1_card', pg_temp.card('s1', 'prof1@guard.mentorable.invalid')::text);
  PERFORM pg_temp.put('s2_card', pg_temp.card('s2', 'prof2@guard.mentorable.invalid')::text);
  PERFORM pg_temp.put('s1_reply', pg_temp.reply('s1', pg_temp.get('s1_card')::uuid,
                                                '{"body": "S1_REPLY_MARK"}')::text);
  PERFORM pg_temp.put('s2_reply', pg_temp.reply('s2', pg_temp.get('s2_card')::uuid,
                                                '{"body": "S2_REPLY_MARK"}')::text);
  PERFORM pg_temp.put('s1_task', pg_temp.task('s1', pg_temp.get('s1_card')::uuid,
    jsonb_build_object('reply_id', pg_temp.get('s1_reply'), 'updated_at', now() - interval '1 day'))::text);
  PERFORM pg_temp.put('s2_task', pg_temp.task('s2', pg_temp.get('s2_card')::uuid,
    jsonb_build_object('reply_id', pg_temp.get('s2_reply'), 'body', 'S2_TASK_MARK'))::text);
END;
$$;
SELECT pg_temp.be('s1');
DO $$
BEGIN
  PERFORM pg_temp.ok('s1 sees their one reply and nothing of s2''s',
    (SELECT count(*) = 1 AND bool_and(r.user_id = pg_temp.u('s1')) FROM public.outreach_replies r)
    AND NOT EXISTS (SELECT 1 FROM public.outreach_replies r WHERE r::text LIKE '%S2_REPLY_MARK%'));
  PERFORM pg_temp.ok('s1 sees their one task and nothing of s2''s',
    (SELECT count(*) = 1 AND bool_and(t.user_id = pg_temp.u('s1')) FROM public.outreach_tasks t)
    AND NOT EXISTS (SELECT 1 FROM public.outreach_tasks t WHERE t::text LIKE '%S2_TASK_MARK%'));

  PERFORM pg_temp.denied('s1 cannot paste a reply of their own',
    format($q$INSERT INTO public.outreach_replies (user_id, contact_id, body) VALUES (%L, %L, 'x')$q$,
           pg_temp.u('s1'), pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot change a reply',
    format($q$UPDATE public.outreach_replies SET red_flags = '[]', safety = false WHERE id = %L$q$, pg_temp.get('s1_reply')));
  PERFORM pg_temp.denied('s1 cannot move or clear where a flag was found',
    format($q$UPDATE public.outreach_replies SET flag_marks = '[]' WHERE id = %L$q$, pg_temp.get('s1_reply')));
  PERFORM pg_temp.denied('s1 cannot paste a reply with marks of their own',
    format($q$INSERT INTO public.outreach_replies (user_id, contact_id, body, flag_marks)
              VALUES (%L, %L, 'x', '[{"kind": "money", "start": 0, "end": 1}]')$q$,
           pg_temp.u('s1'), pg_temp.get('s1_card')));
  PERFORM pg_temp.ok('s1 reads where the flags were found on their own reply',
    (SELECT count(*) = 1 AND bool_and(jsonb_typeof(r.flag_marks) = 'array') FROM public.outreach_replies r));
  PERFORM pg_temp.denied('s1 cannot mark a flagged reply as gone ahead',
    format($q$UPDATE public.outreach_replies SET went_ahead = true WHERE id = %L$q$, pg_temp.get('s1_reply')));
  PERFORM pg_temp.denied('s1 cannot make a task',
    format($q$INSERT INTO public.outreach_tasks (user_id, contact_id, kind, due_on) VALUES (%L, %L, 'thank_you', current_date)$q$,
           pg_temp.u('s1'), pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot delete a task (they dismiss it)',
    format('DELETE FROM public.outreach_tasks WHERE id = %L', pg_temp.get('s1_task')));
  PERFORM pg_temp.denied('s1 cannot empty the tables', 'TRUNCATE public.outreach_tasks, public.outreach_replies');

  PERFORM pg_temp.accepts('s1 can mark a task done, move its date and edit its words and attachment',
    format($q$UPDATE public.outreach_tasks SET status = 'done', due_on = current_date + 3, subject = 'Re: Mine',
              body = 'My own words.', attach = 'own' WHERE id = %L$q$, pg_temp.get('s1_task')));
  PERFORM pg_temp.ok('and the change is stamped by the trigger',
    (SELECT t.updated_at > now() - interval '1 minute' AND t.body = 'My own words.'
       FROM public.outreach_tasks t WHERE t.id = pg_temp.get('s1_task')::uuid));
  PERFORM pg_temp.violates('s1''s words still keep to the CHECKs',
    format($q$UPDATE public.outreach_tasks SET subject = repeat('s', 201) WHERE id = %L$q$, pg_temp.get('s1_task')),
    '23514', 'outreach_tasks_subject_check');
  PERFORM pg_temp.denied('s1 cannot change who a task goes to',
    format($q$UPDATE public.outreach_tasks SET cc = 'someone@else.co' WHERE id = %L$q$, pg_temp.get('s1_task')));
  PERFORM pg_temp.denied('s1 cannot point a task at another card',
    format($q$UPDATE public.outreach_tasks SET to_contact_id = %L WHERE id = %L$q$, pg_temp.get('s2_card'), pg_temp.get('s1_task')));
  -- The page's autosave (saveTask in src/lib/outreach.js) must never name
  -- updated_at: a save that does is refused whole, words and all.
  PERFORM pg_temp.denied('s1 cannot stamp updated_at themselves (the trigger does)',
    format($q$UPDATE public.outreach_tasks SET body = 'x', updated_at = now() WHERE id = %L$q$, pg_temp.get('s1_task')));
  PERFORM pg_temp.denied('s1 cannot move a task to another card',
    format($q$UPDATE public.outreach_tasks SET contact_id = %L WHERE id = %L$q$, pg_temp.get('s2_card'), pg_temp.get('s1_task')));
  PERFORM pg_temp.denied('s1 cannot give a task away',
    format($q$UPDATE public.outreach_tasks SET user_id = %L WHERE id = %L$q$, pg_temp.u('s2'), pg_temp.get('s1_task')));
  PERFORM pg_temp.denied('s1 cannot reset their redrafts',
    format($q$UPDATE public.outreach_tasks SET redrafts_used = 0 WHERE id = %L$q$, pg_temp.get('s1_task')));
  PERFORM pg_temp.denied('s1 cannot unsend a task',
    format($q$UPDATE public.outreach_tasks SET sent_at = NULL WHERE id = %L$q$, pg_temp.get('s1_task')));
  PERFORM pg_temp.denied('s1 cannot change what kind of task it is',
    format($q$UPDATE public.outreach_tasks SET kind = 'apply' WHERE id = %L$q$, pg_temp.get('s1_task')));
  PERFORM pg_temp.ok('s1 changes nothing of s2''s task',
    pg_temp.touched(format($q$UPDATE public.outreach_tasks SET status = 'dismissed' WHERE id = %L$q$,
                           pg_temp.get('s2_task'))) = 0);

  PERFORM pg_temp.accepts('s1 can say how their card ended and when they meet',
    format($q$UPDATE public.outreach_contacts SET outcome = 'shadow', meeting_on = current_date + 7 WHERE id = %L$q$,
           pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot clear a red flag on their card',
    format($q$UPDATE public.outreach_contacts SET flagged = false WHERE id = %L$q$, pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot say who referred a card',
    format($q$UPDATE public.outreach_contacts SET referred_by = NULL WHERE id = %L$q$, pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot set when a reply came',
    format($q$UPDATE public.outreach_contacts SET last_reply_at = now() WHERE id = %L$q$, pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot add a card with an outcome',
    format($q$INSERT INTO public.outreach_contacts (user_id, name, outcome) VALUES (%L, 'X', 'placement')$q$, pg_temp.u('s1')));
  PERFORM pg_temp.ok('s1 changes nothing of s2''s card',
    pg_temp.touched(format($q$UPDATE public.outreach_contacts SET outcome = 'declined' WHERE id = %L$q$,
                           pg_temp.get('s2_card'))) = 0);

  PERFORM pg_temp.ok('s1 deletes nothing of s2''s',
    pg_temp.touched(format('DELETE FROM public.outreach_replies WHERE id = %L', pg_temp.get('s2_reply'))) = 0);
  PERFORM pg_temp.ok('s1 can delete their own reply',
    pg_temp.touched(format('DELETE FROM public.outreach_replies WHERE id = %L', pg_temp.get('s1_reply'))) = 1);
  PERFORM pg_temp.ok('and the task it made is still owed, without the link',
    (SELECT t.reply_id IS NULL FROM public.outreach_tasks t WHERE t.id = pg_temp.get('s1_task')::uuid));
END;
$$;

SELECT pg_temp.be('anon');
DO $$
BEGIN
  PERFORM pg_temp.denied('anon cannot read replies', 'SELECT count(*) FROM public.outreach_replies');
  PERFORM pg_temp.denied('anon cannot read tasks', 'SELECT count(*) FROM public.outreach_tasks');
  PERFORM pg_temp.denied('anon cannot delete replies', 'DELETE FROM public.outreach_replies');
  PERFORM pg_temp.denied('anon cannot change tasks', $q$UPDATE public.outreach_tasks SET status = 'done'$q$);
  PERFORM pg_temp.denied('anon cannot set an outcome', $q$UPDATE public.outreach_contacts SET outcome = 'shadow'$q$);
END;
$$;


-- ── 4. What deleting takes with it ───────────────────────────────────────────
SELECT pg_temp.be('admin');
DO $$
DECLARE
  v_first UUID := pg_temp.card('s3', 'first@guard.mentorable.invalid');
  v_new   UUID;
  v_rep   UUID;
  v_ref   UUID;
  v_thank UUID;
BEGIN
  v_rep := pg_temp.reply('s3', v_first, '{"kind": "referral"}');
  INSERT INTO public.outreach_contacts (user_id, name, stage, created_by, email, referred_by)
  VALUES (pg_temp.u('s3'), 'Guard Referral', 'drafted', 'agent', 'new@guard.mentorable.invalid', v_first)
  RETURNING id INTO v_new;
  v_ref := pg_temp.task('s3', v_new, jsonb_build_object('kind', 'referral', 'reply_id', v_rep, 'to_contact_id', v_new,
                                                       'cc', 'first@guard.mentorable.invalid'));
  v_thank := pg_temp.task('s3', v_first, jsonb_build_object('reply_id', v_rep));

  DELETE FROM public.outreach_contacts WHERE id = v_first;
  PERFORM pg_temp.ok('deleting the first card takes its reply and its thank-you',
    NOT EXISTS (SELECT 1 FROM public.outreach_replies r WHERE r.id = v_rep)
    AND NOT EXISTS (SELECT 1 FROM public.outreach_tasks t WHERE t.id = v_thank));
  PERFORM pg_temp.ok('and the referral card stays, without the link, its task without its reply',
    (SELECT c.referred_by IS NULL FROM public.outreach_contacts c WHERE c.id = v_new)
    AND (SELECT t.reply_id IS NULL FROM public.outreach_tasks t WHERE t.id = v_ref));
  DELETE FROM public.outreach_contacts WHERE id = v_new;
  PERFORM pg_temp.ok('deleting the referral card takes its task',
    NOT EXISTS (SELECT 1 FROM public.outreach_tasks t WHERE t.id = v_ref));

  DELETE FROM auth.users WHERE id = pg_temp.u('s2');
  PERFORM pg_temp.ok('deleting the account takes every reply and task',
    NOT EXISTS (SELECT 1 FROM public.outreach_replies r WHERE r.user_id = pg_temp.u('s2'))
    AND NOT EXISTS (SELECT 1 FROM public.outreach_tasks t WHERE t.user_id = pg_temp.u('s2')));
END;
$$;


-- ── The result ────────────────────────────────────────────────────────────────
SELECT 'outreach replies guard: ' || pg_temp.get('passed') || ' checks passed, 0 failed' AS result,
       pg_temp.get('passed')::int AS passed;

ROLLBACK;
