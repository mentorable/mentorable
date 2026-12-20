-- The outreach queue guard test. Proves, against the real database, what
-- 20261220_beaker_v3.sql promises: the queue of approved emails
-- (public.outreach_queue) is the backend's alone to write, a student reads only
-- their own rows, nobody but the backend can claim an email, and a claim takes
-- one due email per student, at most one on its way at a time, never one that
-- was paused or cancelled, never sooner than the gap after the last. Also the
-- new columns on outreach_finds and outreach_contacts: their CHECKs, the larger
-- caps, and that a student cannot write them.
--
-- Run it after the migration is applied:
--   supabase db query --linked -f supabase/tests/outreach_queue_guard.sql
--
-- It is one transaction that ends in ROLLBACK: the accounts, cards and rows it
-- makes (addresses at guard.mentorable.invalid) never exist outside it, and no
-- email is sent: sending is the backend's, and it never sees these rows. While
-- it runs (a second or two) the real sender's claim waits its turn and finds
-- nothing. Every check raises "GUARD FAILED: <what>" the moment it is wrong,
-- which stops the run and undoes everything; the last row says how many passed.
--
-- One thing a single connection cannot show is two claimers at once: the
-- advisory lock and SKIP LOCKED are checked by reading the function's text.

BEGIN;

-- ── Helpers (in the session's temporary schema, gone with the transaction) ────

-- The people in this test, by a short name.
CREATE FUNCTION pg_temp.u(p_who TEXT) RETURNS UUID LANGUAGE sql IMMUTABLE AS $$
  SELECT ('9a11d200-0000-4000-8000-' || lpad(to_hex(array_position(
    ARRAY['s1', 's2', 's3', 'e1'], p_who)), 12, '0'))::uuid
$$;

-- Become someone: a signed-in person by short name, or 'admin' (the owner, for
-- setting up and looking behind RLS), 'anon' (signed out), 'service' (the
-- backend) or 'nobody' (the signed-in role with no id in its claims).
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
  ELSIF p_who = 'nobody' THEN
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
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

-- Notes carried from one step to the next (a row's id).
CREATE FUNCTION pg_temp.put(p_key TEXT, p_value TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('queue_guard.' || p_key, p_value, true);
END;
$$;
CREATE FUNCTION pg_temp.get(p_key TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT current_setting('queue_guard.' || p_key, true)
$$;

CREATE FUNCTION pg_temp.pass(p_name TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('queue_guard.passed',
                     (coalesce(nullif(current_setting('queue_guard.passed', true), ''), '0')::int + 1)::text,
                     true);
END;
$$;

-- A check: true passes, false or null stops the run.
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
-- given, this constraint (or, for a NOT NULL, this column). Naming the
-- constraint proves the right CHECK fired, not some other one.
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

-- The statement must go through.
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

-- A card for a person, written the way the backend does. Returns its id.
CREATE FUNCTION pg_temp.card(p_who TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID := gen_random_uuid();
BEGIN
  INSERT INTO public.outreach_contacts (id, user_id, name, stage, created_by)
  VALUES (v_id, pg_temp.u(p_who), 'Guard Person', 'drafted', 'agent');
  RETURN v_id;
END;
$$;

-- One queue row for a person, from a valid row with some fields changed (a
-- JSON null sets a column to NULL), on a new card unless one is given.
CREATE FUNCTION pg_temp.q(p_who TEXT, p_set JSONB DEFAULT '{}'::jsonb) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID := gen_random_uuid();
BEGIN
  INSERT INTO public.outreach_queue
  SELECT * FROM jsonb_populate_record(NULL::public.outreach_queue,
    jsonb_build_object(
      'id', v_id, 'batch_id', gen_random_uuid(), 'user_id', pg_temp.u(p_who),
      'contact_id', CASE WHEN p_set ? 'contact_id' THEN NULL ELSE pg_temp.card(p_who) END,
      'kind', 'first', 'from_email', 'guard@guard.mentorable.invalid', 'to_email', 'prof@guard.mentorable.invalid',
      'subject', 'Guard subject', 'body', 'Guard body', 'status', 'queued',
      'send_after', now() - interval '1 minute', 'attempts', 0, 'created_at', now()) || p_set);
  RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.status_of(p_id UUID) RETURNS TEXT LANGUAGE sql AS $$
  SELECT q.status FROM public.outreach_queue q WHERE q.id = p_id
$$;

-- Claim as the backend does; how many of this test's rows came back, for one
-- person or for anyone (a real student's due row, if any, is not counted, and
-- is put back by the ROLLBACK).
CREATE FUNCTION pg_temp.claim(p_who TEXT DEFAULT NULL, p_gap INT DEFAULT 40, p_limit INT DEFAULT 1000)
RETURNS BIGINT LANGUAGE sql AS $$
  SELECT count(*) FROM public.outreach_claim_sends(p_gap, p_limit) c
   WHERE c.user_id::text LIKE '9a11d200-0000-4000-8000-%' AND (p_who IS NULL OR c.user_id = pg_temp.u(p_who))
$$;

-- Clear the board between the claim checks.
CREATE FUNCTION pg_temp.clear() RETURNS VOID LANGUAGE sql AS $$
  DELETE FROM public.outreach_queue q WHERE q.user_id::text LIKE '9a11d200-0000-4000-8000-%'
$$;


-- ── 0. Setup: four accounts ───────────────────────────────────────────────────
SELECT pg_temp.put('passed', '0');

DO $$
BEGIN
  IF to_regclass('public.outreach_queue') IS NULL THEN
    RAISE EXCEPTION 'GUARD FAILED: public.outreach_queue does not exist; apply 20261220_beaker_v3.sql first';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u
              WHERE u.email LIKE 'beaker-%@guard.mentorable.invalid'
                 OR u.id::text LIKE '9a11d200-0000-4000-8000-%') THEN
    RAISE EXCEPTION 'GUARD FAILED: the test accounts already exist; nothing was changed';
  END IF;
END;
$$;

INSERT INTO auth.users
  (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
   raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new,
   email_change)
SELECT pg_temp.u(w), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'beaker-' || w || '@guard.mentorable.invalid', '', now(),
       '{"provider": "email", "providers": ["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', ''
  FROM unnest(ARRAY['s1', 's2', 's3', 'e1']) AS w;

DO $$ BEGIN PERFORM pg_temp.ok('the four test accounts exist',
  (SELECT count(*) FROM auth.users u WHERE u.id::text LIKE '9a11d200-0000-4000-8000-%') = 4); END; $$;


-- ── 1. Shape: RLS, policies, grants, indexes, keys, the function ─────────────
DO $$
DECLARE
  v_priv TEXT;
  v_col  TEXT;
  v_fn   REGPROCEDURE := 'public.outreach_claim_sends(integer, integer)'::regprocedure;
BEGIN
  PERFORM pg_temp.ok('RLS is on',
    (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'public.outreach_queue'::regclass));
  PERFORM pg_temp.ok('exactly one policy, SELECT, for the signed-in role, keyed on (SELECT auth.uid())',
    (SELECT count(*) = 1 AND bool_and(p.cmd = 'SELECT' AND p.roles = ARRAY['authenticated']::name[]
                                      AND p.permissive = 'PERMISSIVE' AND p.qual LIKE '%SELECT auth.uid()%'
                                      AND p.qual LIKE '%user_id%')
       FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'outreach_queue'));

  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
    PERFORM pg_temp.ok('anon holds no ' || v_priv || ' on the queue',
      NOT has_table_privilege('anon', 'public.outreach_queue', v_priv));
    PERFORM pg_temp.ok('a student holds ' || CASE v_priv WHEN 'SELECT' THEN '' ELSE 'no ' END || v_priv || ' on the queue',
      has_table_privilege('authenticated', 'public.outreach_queue', v_priv) = (v_priv = 'SELECT'));
  END LOOP;
  FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'REFERENCES'] LOOP
    PERFORM pg_temp.ok('neither role holds ' || v_priv || ' on any column of the queue',
      NOT has_any_column_privilege('anon', 'public.outreach_queue', v_priv)
      AND NOT has_any_column_privilege('authenticated', 'public.outreach_queue', v_priv));
  END LOOP;
  PERFORM pg_temp.ok('the backend (service role) can read and write the queue',
    has_table_privilege('service_role', 'public.outreach_queue', 'SELECT')
    AND has_table_privilege('service_role', 'public.outreach_queue', 'INSERT')
    AND has_table_privilege('service_role', 'public.outreach_queue', 'UPDATE')
    AND has_table_privilege('service_role', 'public.outreach_queue', 'DELETE'));

  FOREACH v_col IN ARRAY ARRAY['reach', 'unit', 'flags'] LOOP
    PERFORM pg_temp.ok('a student can read outreach_contacts.' || v_col || ' and not write it',
      has_column_privilege('authenticated', 'public.outreach_contacts', v_col, 'SELECT')
      AND NOT has_column_privilege('authenticated', 'public.outreach_contacts', v_col, 'INSERT')
      AND NOT has_column_privilege('authenticated', 'public.outreach_contacts', v_col, 'UPDATE')
      AND NOT has_column_privilege('anon', 'public.outreach_contacts', v_col, 'UPDATE'));
  END LOOP;
  PERFORM pg_temp.ok('a student still cannot write outreach_finds',
    NOT has_any_column_privilege('authenticated', 'public.outreach_finds', 'INSERT')
    AND NOT has_any_column_privilege('authenticated', 'public.outreach_finds', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.outreach_finds', 'DELETE'));
  PERFORM pg_temp.ok('a student keeps the column grants they had on their own cards',
    has_column_privilege('authenticated', 'public.outreach_contacts', 'body', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.outreach_contacts', 'stage', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.outreach_contacts', 'email', 'UPDATE'));

  PERFORM pg_temp.ok('the live index is unique, per card and kind, over the three live statuses',
    EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
             WHERE c.relname = 'outreach_queue_live_key' AND i.indisunique AND i.indisvalid
               AND pg_get_indexdef(i.indexrelid) LIKE '%(contact_id, kind)%'
               AND pg_get_expr(i.indpred, i.indrelid) LIKE '%queued%'
               AND pg_get_expr(i.indpred, i.indrelid) LIKE '%sending%'
               AND pg_get_expr(i.indpred, i.indrelid) LIKE '%paused%'
               AND pg_get_expr(i.indpred, i.indrelid) NOT LIKE '%sent%'
               AND pg_get_expr(i.indpred, i.indrelid) NOT LIKE '%failed%'));
  PERFORM pg_temp.ok('the student''s list, the due rows and the card each have an index',
    (SELECT count(*) FROM pg_indexes i WHERE i.schemaname = 'public'
        AND i.indexname IN ('outreach_queue_user_idx', 'outreach_queue_due_idx', 'outreach_queue_contact_idx')) = 3);
  PERFORM pg_temp.ok('user_id and contact_id both cascade on delete',
    (SELECT count(*) FROM pg_constraint c
      WHERE c.conrelid = 'public.outreach_queue'::regclass AND c.contype = 'f' AND c.confdeltype = 'c'
        AND c.confrelid IN ('auth.users'::regclass, 'public.outreach_contacts'::regclass)) = 2);

  PERFORM pg_temp.ok('the claim is SECURITY DEFINER with an empty search_path',
    (SELECT p.prosecdef AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS s WHERE s IN ('search_path=', 'search_path=""'))
       FROM pg_proc p WHERE p.oid = v_fn));
  PERFORM pg_temp.ok('only the backend may call the claim',
    has_function_privilege('service_role', v_fn, 'EXECUTE')
    AND NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
    AND NOT has_function_privilege('anon', v_fn, 'EXECUTE'));
  PERFORM pg_temp.ok('the claim runs one caller at a time and skips a row someone else holds',
    (SELECT p.prosrc LIKE '%pg_try_advisory_xact_lock%' AND p.prosrc LIKE '%SKIP LOCKED%'
       FROM pg_proc p WHERE p.oid = v_fn));
END;
$$;


-- ── 2. The new columns and the larger caps, as the backend writes them ───────
SELECT pg_temp.be('service');
DO $$
DECLARE
  v_find UUID;
  v_card UUID := pg_temp.card('s3');
  v_old  UUID;
BEGIN
  INSERT INTO public.outreach_finds (user_id, goal) VALUES (pg_temp.u('s3'), 'A goal from before v3')
  RETURNING id INTO v_old;
  PERFORM pg_temp.ok('a find written the old way gets no ask, age or depth, and empty lists',
    (SELECT f.ask IS NULL AND f.age_band IS NULL AND f.depth IS NULL AND f.depth_items = '[]'::jsonb
            AND f.programs = '[]'::jsonb FROM public.outreach_finds f WHERE f.id = v_old));
  PERFORM pg_temp.ok('a card written the old way gets no reach, no unit and no flags',
    (SELECT c.reach IS NULL AND c.unit = '' AND c.flags = '[]'::jsonb
       FROM public.outreach_contacts c WHERE c.id = v_card));

  INSERT INTO public.outreach_finds (user_id, goal, ask, age_band, depth, depth_items, programs, candidates, picks)
  VALUES (pg_temp.u('s3'), 'A goal from v3', 'research', '16_17', 'some', '["Reef Club"]', '[{"name": "Guard camp"}]',
          jsonb_build_array(repeat('c', 110000)), (SELECT jsonb_agg(n) FROM generate_series(0, 49) AS n))
  RETURNING id INTO v_find;
  PERFORM pg_temp.ok('a find holds 110,000 bytes of candidates and 50 picks',
    (SELECT jsonb_array_length(f.picks) = 50 FROM public.outreach_finds f WHERE f.id = v_find));

  PERFORM pg_temp.violates('candidates stop at 120,000 bytes',
    format($q$UPDATE public.outreach_finds SET candidates = jsonb_build_array(repeat('c', 120001)) WHERE id = %L$q$, v_find),
    '23514', 'outreach_finds_candidates_check');
  PERFORM pg_temp.violates('candidates must be an array',
    format($q$UPDATE public.outreach_finds SET candidates = '{}' WHERE id = %L$q$, v_find),
    '23514', 'outreach_finds_candidates_check');
  PERFORM pg_temp.violates('51 picks are refused',
    format($q$UPDATE public.outreach_finds SET picks = (SELECT jsonb_agg(n) FROM generate_series(0, 50) AS n) WHERE id = %L$q$, v_find),
    '23514', 'outreach_finds_picks_check');
  PERFORM pg_temp.violates('ask must be one of the three',
    format($q$UPDATE public.outreach_finds SET ask = 'job' WHERE id = %L$q$, v_find), '23514', NULL);
  PERFORM pg_temp.violates('age_band must be one of the three',
    format($q$UPDATE public.outreach_finds SET age_band = '12' WHERE id = %L$q$, v_find), '23514', NULL);
  PERFORM pg_temp.violates('depth must be none or some',
    format($q$UPDATE public.outreach_finds SET depth = 'lots' WHERE id = %L$q$, v_find), '23514', NULL);
  PERFORM pg_temp.violates('depth_items stop at 8',
    format($q$UPDATE public.outreach_finds SET depth_items = '[1,2,3,4,5,6,7,8,9]' WHERE id = %L$q$, v_find), '23514', NULL);
  PERFORM pg_temp.violates('programs stop at 6',
    format($q$UPDATE public.outreach_finds SET programs = '[1,2,3,4,5,6,7]' WHERE id = %L$q$, v_find), '23514', NULL);
  PERFORM pg_temp.violates('programs stop at 8,000 bytes',
    format($q$UPDATE public.outreach_finds SET programs = jsonb_build_array(repeat('p', 8001)) WHERE id = %L$q$, v_find),
    '23514', NULL);

  PERFORM pg_temp.accepts('every reach is fine on a card',
    format($q$UPDATE public.outreach_contacts SET reach = r FROM unnest(ARRAY['approachable', 'senior', 'out_of_reach']) AS r WHERE id = %L$q$, v_card));
  PERFORM pg_temp.violates('reach must be one of the three',
    format($q$UPDATE public.outreach_contacts SET reach = 'famous' WHERE id = %L$q$, v_card), '23514', NULL);
  PERFORM pg_temp.violates('unit stops at 160 characters',
    format($q$UPDATE public.outreach_contacts SET unit = repeat('u', 161) WHERE id = %L$q$, v_card), '23514', NULL);
  PERFORM pg_temp.violates('flags stop at 6',
    format($q$UPDATE public.outreach_contacts SET flags = '[1,2,3,4,5,6,7]' WHERE id = %L$q$, v_card), '23514', NULL);
  PERFORM pg_temp.violates('flags must be an array',
    format($q$UPDATE public.outreach_contacts SET flags = '{"kind": "team_inbox"}' WHERE id = %L$q$, v_card), '23514', NULL);
END;
$$;


-- ── 3. Every CHECK on the queue refuses a bad value ──────────────────────────
DO $$
BEGIN
  PERFORM pg_temp.violates('kind must be first or followup',
    $q$SELECT pg_temp.q('s3', '{"kind": "third"}')$q$, '23514', 'outreach_queue_kind_check');
  PERFORM pg_temp.violates('status must be one of the six',
    $q$SELECT pg_temp.q('s3', '{"status": "done"}')$q$, '23514', 'outreach_queue_status_check');
  PERFORM pg_temp.accepts('every listed status is fine',
    $q$SELECT pg_temp.q('s3', jsonb_build_object('status', s)) FROM unnest(ARRAY['queued', 'sending', 'sent', 'failed', 'cancelled', 'paused']) AS s$q$);
  PERFORM pg_temp.violates('from_email cannot be NULL',
    $q$SELECT pg_temp.q('s3', '{"from_email": null}')$q$, '23502', 'from_email');
  PERFORM pg_temp.violates('from_email cannot be empty',
    $q$SELECT pg_temp.q('s3', '{"from_email": ""}')$q$, '23514', 'outreach_queue_from_email_check');
  PERFORM pg_temp.violates('to_email cannot be over 254 characters',
    format($q$SELECT pg_temp.q('s3', %L)$q$, jsonb_build_object('to_email', repeat('t', 255))),
    '23514', 'outreach_queue_to_email_check');
  PERFORM pg_temp.violates('subject stops at 200 characters',
    format($q$SELECT pg_temp.q('s3', %L)$q$, jsonb_build_object('subject', repeat('s', 201))),
    '23514', 'outreach_queue_subject_check');
  PERFORM pg_temp.violates('body cannot be empty',
    $q$SELECT pg_temp.q('s3', '{"body": ""}')$q$, '23514', 'outreach_queue_body_check');
  PERFORM pg_temp.violates('body stops at 4,000 characters',
    format($q$SELECT pg_temp.q('s3', %L)$q$, jsonb_build_object('body', repeat('b', 4001))),
    '23514', 'outreach_queue_body_check');
  PERFORM pg_temp.violates('attempts cannot be negative',
    $q$SELECT pg_temp.q('s3', '{"attempts": -1}')$q$, '23514', 'outreach_queue_attempts_check');
  PERFORM pg_temp.violates('code stops at 60 characters',
    format($q$SELECT pg_temp.q('s3', %L)$q$, jsonb_build_object('code', repeat('c', 61))),
    '23514', 'outreach_queue_code_check');
  PERFORM pg_temp.violates('message stops at 300 characters',
    format($q$SELECT pg_temp.q('s3', %L)$q$, jsonb_build_object('message', repeat('m', 301))),
    '23514', 'outreach_queue_message_check');
  PERFORM pg_temp.violates('a row needs a real card',
    $q$SELECT pg_temp.q('s3', '{"contact_id": "11111111-2222-4333-8444-555555555555"}')$q$, '23503', NULL);
  PERFORM pg_temp.violates('a row needs a real account',
    $q$SELECT pg_temp.q('s3', '{"user_id": "11111111-2222-4333-8444-555555555555"}')$q$, '23503', NULL);
  PERFORM pg_temp.clear();
END;
$$;


-- ── 4. One live row per card and kind ────────────────────────────────────────
DO $$
DECLARE
  v_card UUID := pg_temp.card('s3');
  v_live TEXT;
  v_row  UUID;
BEGIN
  FOREACH v_live IN ARRAY ARRAY['queued', 'sending', 'paused'] LOOP
    v_row := pg_temp.q('s3', jsonb_build_object('contact_id', v_card, 'status', v_live));
    PERFORM pg_temp.violates('a second live row is refused while one is ' || v_live,
      format($q$SELECT pg_temp.q('s3', %L)$q$, jsonb_build_object('contact_id', v_card)),
      '23505', 'outreach_queue_live_key');
    DELETE FROM public.outreach_queue WHERE id = v_row;
  END LOOP;
  PERFORM pg_temp.q('s3', jsonb_build_object('contact_id', v_card));
  PERFORM pg_temp.accepts('the other kind has its own place',
    format($q$SELECT pg_temp.q('s3', %L)$q$, jsonb_build_object('contact_id', v_card, 'kind', 'followup')));
  -- A Send all is one INSERT: one refused row means none of them is queued.
  PERFORM pg_temp.violates('a batch with one card already waiting is refused whole',
    format($q$INSERT INTO public.outreach_queue (batch_id, user_id, contact_id, kind, from_email, to_email, body, send_after)
              SELECT gen_random_uuid(), pg_temp.u('s3'), c, 'first', 'a@b.co', 'c@d.co', 'x', now()
                FROM unnest(ARRAY[pg_temp.card('s3'), %L::uuid]) AS c$q$, v_card),
    '23505', 'outreach_queue_live_key');
  PERFORM pg_temp.ok('and left nothing of itself behind',
    (SELECT count(*) FROM public.outreach_queue q WHERE q.user_id = pg_temp.u('s3')) = 2);
  UPDATE public.outreach_queue SET status = 'failed', settled_at = now() WHERE contact_id = v_card;
  PERFORM pg_temp.accepts('a card whose email failed can be queued again',
    format($q$SELECT pg_temp.q('s3', %L)$q$, jsonb_build_object('contact_id', v_card)));
  PERFORM pg_temp.clear();
END;
$$;


-- ── 5. The claim ─────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_a UUID; v_b UUID; v_c UUID; v_d UUID;
  r   public.outreach_queue;
BEGIN
  -- One per student, their earliest, marked and counted.
  v_a := pg_temp.q('s1', jsonb_build_object('send_after', now() - interval '5 minutes', 'code', 'send_failed', 'message', 'x'));
  v_b := pg_temp.q('s1', jsonb_build_object('send_after', now() - interval '9 minutes'));
  v_c := pg_temp.q('s2');
  PERFORM pg_temp.ok('one claim takes one email from each student with one due', pg_temp.claim() = 2);
  PERFORM pg_temp.ok('and it is each student''s earliest',
    pg_temp.status_of(v_b) = 'sending' AND pg_temp.status_of(v_c) = 'sending' AND pg_temp.status_of(v_a) = 'queued');
  SELECT * INTO r FROM public.outreach_queue q WHERE q.id = v_b;
  PERFORM pg_temp.ok('a claimed row has its time and one attempt', r.claimed_at IS NOT NULL AND r.attempts = 1);

  -- Nothing more while one is on its way, whatever the gap.
  PERFORM pg_temp.ok('a second claim straight after takes nothing', pg_temp.claim() = 0);
  PERFORM pg_temp.ok('not even with no gap asked for', pg_temp.claim(NULL, 0) = 0);

  -- The gap counts from a sent or a failed row.
  UPDATE public.outreach_queue SET status = 'sent', settled_at = now() - interval '10 seconds' WHERE id = v_b;
  PERFORM pg_temp.ok('10 seconds after one was sent is too soon', pg_temp.claim('s1') = 0);
  UPDATE public.outreach_queue SET status = 'failed' WHERE id = v_b;
  PERFORM pg_temp.ok('10 seconds after one failed is too soon', pg_temp.claim('s1') = 0);
  UPDATE public.outreach_queue SET settled_at = now() - interval '41 seconds' WHERE id = v_b;
  PERFORM pg_temp.ok('41 seconds after is not', pg_temp.claim('s1') = 1 AND pg_temp.status_of(v_a) = 'sending');
  PERFORM pg_temp.ok('a claim clears the last try''s code and message',
    (SELECT q.code IS NULL AND q.message IS NULL FROM public.outreach_queue q WHERE q.id = v_a));
  PERFORM pg_temp.clear();

  -- A cancelled one does not hold the next back.
  PERFORM pg_temp.q('s1', jsonb_build_object('status', 'cancelled', 'settled_at', now()));
  PERFORM pg_temp.q('s1');
  PERFORM pg_temp.ok('a row cancelled a moment ago is not a send to wait after', pg_temp.claim('s1') = 1);
  PERFORM pg_temp.clear();

  -- Never early, never paused, cancelled or settled.
  v_d := pg_temp.q('s1', jsonb_build_object('send_after', now() + interval '1 minute'));
  PERFORM pg_temp.ok('an email is never claimed before its time', pg_temp.claim('s1') = 0);
  PERFORM pg_temp.q('s2', '{"status": "paused"}');
  PERFORM pg_temp.q('s2', '{"status": "cancelled"}');
  PERFORM pg_temp.q('s2', '{"status": "sent"}');
  PERFORM pg_temp.q('s2', '{"status": "failed"}');
  PERFORM pg_temp.ok('a paused, cancelled, sent or failed row is never claimed', pg_temp.claim('s2') = 0);
  UPDATE public.outreach_queue SET send_after = now() WHERE id = v_d;
  PERFORM pg_temp.ok('due exactly now counts as due', pg_temp.claim('s1') = 1);
  PERFORM pg_temp.clear();

  -- The limit, and odd arguments.
  PERFORM pg_temp.q('s1'); PERFORM pg_temp.q('s2');
  PERFORM pg_temp.ok('a limit of 0 takes nothing', pg_temp.claim(NULL, 40, 0) = 0);
  PERFORM pg_temp.ok('a NULL limit takes nothing', pg_temp.claim(NULL, 40, NULL) = 0);
  PERFORM pg_temp.ok('a NULL gap is no gap', pg_temp.claim(NULL, NULL) = 2);
  PERFORM pg_temp.clear();
END;
$$;

-- Cancelling and the sender never overwrite each other: each change names the
-- status it expects, so the one that comes second touches nothing.
DO $$
DECLARE
  v_a UUID := pg_temp.q('s1');
  v_n BIGINT;
BEGIN
  PERFORM pg_temp.ok('the row is claimed', pg_temp.claim('s1') = 1);
  UPDATE public.outreach_queue SET status = 'cancelled', settled_at = now()
   WHERE user_id = pg_temp.u('s1') AND status IN ('queued', 'paused');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM pg_temp.ok('a cancel does not touch an email on its way', v_n = 0 AND pg_temp.status_of(v_a) = 'sending');
  UPDATE public.outreach_queue SET status = 'cancelled' WHERE id = v_a;
  UPDATE public.outreach_queue SET status = 'queued' WHERE id = v_a AND status = 'sending' AND code IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM pg_temp.ok('a cancelled email is not put back by the sender', v_n = 0 AND pg_temp.status_of(v_a) = 'cancelled');
  PERFORM pg_temp.clear();
END;
$$;


-- ── 6. A student reads their own rows and writes nothing ─────────────────────
DO $$
BEGIN
  PERFORM pg_temp.put('s1_card', pg_temp.card('s1')::text);
  PERFORM pg_temp.put('s2_card', pg_temp.card('s2')::text);
  PERFORM pg_temp.put('s1_row', pg_temp.q('s1', jsonb_build_object('contact_id', pg_temp.get('s1_card'),
                                                                   'body', 'S1_MARK'))::text);
  PERFORM pg_temp.put('s2_row', pg_temp.q('s2', jsonb_build_object('contact_id', pg_temp.get('s2_card'),
                                                                   'body', 'S2_MARK'))::text);
END;
$$;
SELECT pg_temp.be('s1');
DO $$
BEGIN
  PERFORM pg_temp.ok('s1 sees their one row and nothing else',
    (SELECT count(*) = 1 AND bool_and(q.user_id = pg_temp.u('s1')) FROM public.outreach_queue q));
  PERFORM pg_temp.ok('nothing of s2''s email reaches s1',
    NOT EXISTS (SELECT 1 FROM public.outreach_queue q WHERE q.id = pg_temp.get('s2_row')::uuid OR q::text LIKE '%S2_MARK%'));
  PERFORM pg_temp.denied('s1 cannot queue an email',
    format($q$INSERT INTO public.outreach_queue (batch_id, user_id, contact_id, kind, from_email, to_email, body, send_after)
              VALUES (gen_random_uuid(), %L, %L, 'followup', 'a@b.co', 'c@d.co', 'x', now())$q$,
           pg_temp.u('s1'), pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot queue an email as s2',
    format($q$INSERT INTO public.outreach_queue (batch_id, user_id, contact_id, kind, from_email, to_email, body, send_after)
              VALUES (gen_random_uuid(), %L, %L, 'followup', 'a@b.co', 'c@d.co', 'x', now())$q$,
           pg_temp.u('s2'), pg_temp.get('s2_card')));
  PERFORM pg_temp.denied('s1 cannot change where their email goes',
    format($q$UPDATE public.outreach_queue SET to_email = 'someone@else.co' WHERE id = %L$q$, pg_temp.get('s1_row')));
  PERFORM pg_temp.denied('s1 cannot change what it says',
    format($q$UPDATE public.outreach_queue SET body = 'x' WHERE id = %L$q$, pg_temp.get('s1_row')));
  PERFORM pg_temp.denied('s1 cannot move its time or its status',
    format($q$UPDATE public.outreach_queue SET send_after = now(), status = 'queued' WHERE id = %L$q$, pg_temp.get('s1_row')));
  PERFORM pg_temp.denied('s1 cannot delete it',
    format('DELETE FROM public.outreach_queue WHERE id = %L', pg_temp.get('s1_row')));
  PERFORM pg_temp.denied('s1 cannot empty the queue', 'TRUNCATE public.outreach_queue');
  PERFORM pg_temp.denied('s1 cannot claim emails', 'SELECT * FROM public.outreach_claim_sends(0, 100)');

  PERFORM pg_temp.denied('s1 cannot set their card''s reach',
    format($q$UPDATE public.outreach_contacts SET reach = 'approachable' WHERE id = %L$q$, pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot set its unit',
    format($q$UPDATE public.outreach_contacts SET unit = 'Biology' WHERE id = %L$q$, pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot clear its flags',
    format($q$UPDATE public.outreach_contacts SET flags = '[]' WHERE id = %L$q$, pg_temp.get('s1_card')));
  PERFORM pg_temp.denied('s1 cannot add a card with a reach',
    format($q$INSERT INTO public.outreach_contacts (user_id, name, reach) VALUES (%L, 'X', 'senior')$q$, pg_temp.u('s1')));
  PERFORM pg_temp.denied('s1 cannot write a find',
    format($q$INSERT INTO public.outreach_finds (user_id, goal, depth) VALUES (%L, 'A goal of my own', 'some')$q$, pg_temp.u('s1')));
  PERFORM pg_temp.accepts('s1 can still move their own card ("They replied")',
    format($q$UPDATE public.outreach_contacts SET stage = 'heard_back' WHERE id = %L$q$, pg_temp.get('s1_card')));
END;
$$;

SELECT pg_temp.be('e1');
DO $$ BEGIN PERFORM pg_temp.ok('a student with nothing queued sees an empty queue',
  (SELECT count(*) FROM public.outreach_queue) = 0); END; $$;
SELECT pg_temp.be('nobody');
DO $$ BEGIN PERFORM pg_temp.ok('signed in with no id: sees nothing',
  (SELECT count(*) FROM public.outreach_queue) = 0); END; $$;

SELECT pg_temp.be('anon');
DO $$
BEGIN
  PERFORM pg_temp.denied('anon cannot read the queue', 'SELECT count(*) FROM public.outreach_queue');
  PERFORM pg_temp.denied('anon cannot write it', $q$UPDATE public.outreach_queue SET status = 'queued'$q$);
  PERFORM pg_temp.denied('anon cannot delete from it', 'DELETE FROM public.outreach_queue');
  PERFORM pg_temp.denied('anon cannot claim emails', 'SELECT * FROM public.outreach_claim_sends(0, 100)');
END;
$$;


-- ── 7. Deleting a card, or the account, takes its rows with it ───────────────
SELECT pg_temp.be('s1');
DELETE FROM public.outreach_contacts WHERE id = pg_temp.get('s1_card')::uuid;
SELECT pg_temp.be('admin');
DO $$ BEGIN PERFORM pg_temp.ok('a student deleting their card takes its waiting email with it, and nobody else''s',
  NOT EXISTS (SELECT 1 FROM public.outreach_queue q WHERE q.id = pg_temp.get('s1_row')::uuid)
  AND EXISTS (SELECT 1 FROM public.outreach_queue q WHERE q.id = pg_temp.get('s2_row')::uuid)); END; $$;
DELETE FROM auth.users WHERE id = pg_temp.u('s2');
DO $$ BEGIN PERFORM pg_temp.ok('deleting the account takes every row',
  NOT EXISTS (SELECT 1 FROM public.outreach_queue q WHERE q.user_id = pg_temp.u('s2'))); END; $$;


-- ── The result ────────────────────────────────────────────────────────────────
SELECT 'outreach queue guard: ' || pg_temp.get('passed') || ' checks passed, 0 failed' AS result,
       pg_temp.get('passed')::int AS passed;

ROLLBACK;
