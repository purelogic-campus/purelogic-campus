-- Tabelle für verifizierte Campus-Nutzer & Community-Mitglieder (Nicht-Studierende)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  username TEXT,
  full_name TEXT,
  avatar_url TEXT,
  bio TEXT,
  university TEXT NOT NULL DEFAULT 'Universität Wien',
  account_type TEXT NOT NULL DEFAULT 'student',
  is_verified_student BOOLEAN NOT NULL DEFAULT false,
  allow_non_student_contact BOOLEAN NOT NULL DEFAULT true,
  allow_non_student_posts BOOLEAN NOT NULL DEFAULT true,
  login_count INT NOT NULL DEFAULT 0,
  last_feed_feedback_login_count INT NOT NULL DEFAULT 0,
  logic_score INT DEFAULT 0,
  is_admin BOOLEAN DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS bio TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL DEFAULT 'student';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_verified_student BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS allow_non_student_contact BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS allow_non_student_posts BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS login_count INT NOT NULL DEFAULT 0;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS last_feed_feedback_login_count INT NOT NULL DEFAULT 0;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_staff_verified BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS staff_role TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS staff_department TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS staff_institution TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS staff_verified_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS staff_verified_by TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_account_type_check') THEN
    ALTER TABLE public.users ADD CONSTRAINT users_account_type_check CHECK (account_type IN ('student', 'non_student'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_account_type ON public.users (account_type, is_verified_student);

-- ============================================================================
-- Punkt 64: Zentrale Admin-Prüfung ohne unsichere '%admin%'-E-Mail-Wildcard
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_app_admin(p_email TEXT DEFAULT NULL)
RETURNS BOOLEAN AS $$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(NULLIF(p_email, ''), auth.jwt() ->> 'email', '')));
BEGIN
  IF v_email = '' THEN RETURN false; END IF;
  IF v_email IN ('office@pure-logic.at', 'admin@pure-logic.at') THEN RETURN true; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.users u
    WHERE LOWER(u.email) = v_email AND COALESCE(u.is_admin, false) = true
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- ============================================================================
-- Punkt 65: Schutz-Trigger, RLS & atomare RPCs für public.users & media_posts
-- ============================================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users_select_authenticated" ON public.users;
CREATE POLICY "users_select_authenticated" ON public.users FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "users_insert_own" ON public.users;
CREATE POLICY "users_insert_own" ON public.users FOR INSERT TO authenticated WITH CHECK (
  LOWER(email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "users_update_own_or_admin" ON public.users;
CREATE POLICY "users_update_own_or_admin" ON public.users FOR UPDATE TO authenticated USING (
  LOWER(email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
) WITH CHECK (
  LOWER(email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

CREATE OR REPLACE FUNCTION public.protect_users_sensitive_columns()
RETURNS TRIGGER AS $$
DECLARE
  v_bypass BOOLEAN := (COALESCE(current_setting('app.allow_protected_user_update', true), '') = 'on');
  v_jwt_email TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_is_ac_at BOOLEAN;
BEGIN
  IF v_bypass OR (v_jwt_email <> '' AND public.is_app_admin(v_jwt_email)) OR v_jwt_email = '' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_is_ac_at := LOWER(COALESCE(NEW.email, '')) LIKE '%.ac.at';
    NEW.is_admin := false;
    NEW.is_verified_student := (v_is_ac_at AND COALESCE(NEW.account_type, 'student') <> 'non_student');
    NEW.account_type := CASE WHEN NEW.is_verified_student THEN 'student' ELSE 'non_student' END;
    NEW.is_staff_verified := false;
    NEW.staff_role := NULL;
    NEW.staff_department := NULL;
    NEW.staff_institution := NULL;
    NEW.staff_verified_at := NULL;
    NEW.staff_verified_by := NULL;
    NEW.logic_score := LEAST(GREATEST(COALESCE(NEW.logic_score, 0), 0), 50);
    NEW.login_count := 0;
    NEW.last_feed_feedback_login_count := 0;
    RETURN NEW;
  END IF;

  NEW.email := OLD.email;
  NEW.is_admin := OLD.is_admin;
  NEW.account_type := OLD.account_type;
  NEW.is_verified_student := OLD.is_verified_student;
  NEW.is_staff_verified := OLD.is_staff_verified;
  NEW.staff_role := OLD.staff_role;
  NEW.staff_department := OLD.staff_department;
  NEW.staff_institution := OLD.staff_institution;
  NEW.staff_verified_at := OLD.staff_verified_at;
  NEW.staff_verified_by := OLD.staff_verified_by;
  NEW.logic_score := OLD.logic_score;
  NEW.login_count := OLD.login_count;
  NEW.last_feed_feedback_login_count := OLD.last_feed_feedback_login_count;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_users_sensitive_columns ON public.users;
CREATE TRIGGER trg_protect_users_sensitive_columns
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.protect_users_sensitive_columns();

CREATE OR REPLACE FUNCTION public.increment_my_login_count()
RETURNS TABLE(login_count INT, last_feed_feedback_login_count INT) AS $$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
BEGIN
  IF v_email = '' THEN RAISE EXCEPTION 'Nicht authentifiziert' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('app.allow_protected_user_update', 'on', true);
  RETURN QUERY
  UPDATE public.users u
  SET login_count = COALESCE(u.login_count, 0) + 1
  WHERE LOWER(u.email) = v_email
  RETURNING u.login_count, u.last_feed_feedback_login_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.mark_my_feed_feedback_done(p_login_count INT)
RETURNS INT AS $$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_next INT := 0;
BEGIN
  IF v_email = '' THEN RAISE EXCEPTION 'Nicht authentifiziert' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('app.allow_protected_user_update', 'on', true);
  UPDATE public.users u
  SET last_feed_feedback_login_count = GREATEST(
    COALESCE(u.last_feed_feedback_login_count, 0),
    LEAST(GREATEST(COALESCE(p_login_count, 0), 0), COALESCE(u.login_count, 0))
  )
  WHERE LOWER(u.email) = v_email
  RETURNING u.last_feed_feedback_login_count INTO v_next;
  RETURN COALESCE(v_next, 0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.award_my_points(p_action TEXT)
RETURNS INT AS $$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_delta INT := 0;
  v_next_score INT := 0;
BEGIN
  IF v_email = '' THEN RAISE EXCEPTION 'Nicht authentifiziert' USING ERRCODE = '42501'; END IF;
  v_delta := CASE LOWER(TRIM(COALESCE(p_action, '')))
    WHEN 'flash_drop' THEN 50
    WHEN 'quiz_correct' THEN 25
    WHEN 'prof_review' THEN 15
    WHEN 'profile_save' THEN 10
    WHEN 'bug_report' THEN 5
    ELSE 0
  END;
  IF v_delta <= 0 THEN RAISE EXCEPTION 'Unbekannte Punkte-Aktion' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('app.allow_protected_user_update', 'on', true);
  UPDATE public.users u
  SET logic_score = COALESCE(u.logic_score, 0) + v_delta
  WHERE LOWER(u.email) = v_email
  RETURNING u.logic_score INTO v_next_score;
  RETURN COALESCE(v_next_score, 0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.claim_creator_milestone_points(p_milestone_key TEXT, p_points INT)
RETURNS INT AS $$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_month_key TEXT := TO_CHAR(NOW(), 'YYYY-MM');
  v_safe_points INT := LEAST(GREATEST(COALESCE(p_points, 0), 0), 1000);
  v_already_claimed BOOLEAN := false;
  v_next_score INT := 0;
BEGIN
  IF v_email = '' THEN RAISE EXCEPTION 'Nicht authentifiziert' USING ERRCODE = '42501'; END IF;
  IF v_safe_points <= 0 OR NULLIF(TRIM(p_milestone_key), '') IS NULL THEN RAISE EXCEPTION 'Ungültiger Meilenstein' USING ERRCODE = '22023'; END IF;
  IF to_regclass('public.creator_milestone_claims') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.creator_milestone_claims WHERE LOWER(creator_email) = $1 AND milestone_key = $2 AND month_key = $3)'
      INTO v_already_claimed USING v_email, p_milestone_key, v_month_key;
    IF v_already_claimed THEN RAISE EXCEPTION 'Meilenstein diesen Monat bereits eingelöst' USING ERRCODE = '23505'; END IF;
    EXECUTE 'INSERT INTO public.creator_milestone_claims (id, creator_email, milestone_key, month_key, points_awarded, created_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW())'
      USING v_email, p_milestone_key, v_month_key, v_safe_points;
  END IF;
  PERFORM set_config('app.allow_protected_user_update', 'on', true);
  UPDATE public.users u
  SET logic_score = COALESCE(u.logic_score, 0) + v_safe_points
  WHERE LOWER(u.email) = v_email
  RETURNING u.logic_score INTO v_next_score;
  RETURN COALESCE(v_next_score, 0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.redeem_creator_reward_points(p_cost INT)
RETURNS INT AS $$
DECLARE
  v_email TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_cost INT := COALESCE(p_cost, 0);
  v_next_score INT;
BEGIN
  IF v_email = '' THEN RAISE EXCEPTION 'Nicht authentifiziert' USING ERRCODE = '42501'; END IF;
  IF v_cost <= 0 OR v_cost > 10000 THEN RAISE EXCEPTION 'Ungültiger Prämien-Betrag' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('app.allow_protected_user_update', 'on', true);
  UPDATE public.users u
  SET logic_score = COALESCE(u.logic_score, 0) - v_cost
  WHERE LOWER(u.email) = v_email AND COALESCE(u.logic_score, 0) >= v_cost
  RETURNING u.logic_score INTO v_next_score;
  IF v_next_score IS NULL THEN RAISE EXCEPTION 'Nicht genügend Punkte' USING ERRCODE = '22023'; END IF;
  RETURN v_next_score;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.transfer_live_support_points(p_recipient_email TEXT, p_cost INT, p_recipient_bonus INT)
RETURNS JSONB AS $$
DECLARE
  v_sender TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_recipient TEXT := LOWER(TRIM(COALESCE(p_recipient_email, '')));
  v_cost INT := COALESCE(p_cost, 0);
  v_bonus INT := LEAST(GREATEST(COALESCE(p_recipient_bonus, 0), 0), 10000);
  v_sender_score INT;
  v_recipient_score INT;
BEGIN
  IF v_sender = '' THEN RAISE EXCEPTION 'Nicht authentifiziert' USING ERRCODE = '42501'; END IF;
  IF v_recipient = '' OR v_sender = v_recipient THEN RAISE EXCEPTION 'Ungültiger Empfänger' USING ERRCODE = '22023'; END IF;
  IF v_cost <= 0 OR v_cost > 10000 THEN RAISE EXCEPTION 'Ungültiger Punktbetrag' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('app.allow_protected_user_update', 'on', true);
  UPDATE public.users u
  SET logic_score = COALESCE(u.logic_score, 0) - v_cost
  WHERE LOWER(u.email) = v_sender AND COALESCE(u.logic_score, 0) >= v_cost
  RETURNING u.logic_score INTO v_sender_score;
  IF v_sender_score IS NULL THEN RAISE EXCEPTION 'Nicht genügend Punkte' USING ERRCODE = '22023'; END IF;
  IF v_bonus > 0 THEN
    UPDATE public.users u
    SET logic_score = COALESCE(u.logic_score, 0) + v_bonus
    WHERE LOWER(u.email) = v_recipient
    RETURNING u.logic_score INTO v_recipient_score;
  END IF;
  RETURN jsonb_build_object('ok', true, 'sender_score', v_sender_score, 'recipient_score', COALESCE(v_recipient_score, 0));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.award_stream_like_point(p_host_email TEXT)
RETURNS INT AS $$
DECLARE
  v_sender TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_host TEXT := LOWER(TRIM(COALESCE(p_host_email, '')));
  v_host_score INT := 0;
BEGIN
  IF v_sender = '' OR v_host = '' OR v_sender = v_host THEN RETURN 0; END IF;
  PERFORM set_config('app.allow_protected_user_update', 'on', true);
  UPDATE public.users u
  SET logic_score = COALESCE(u.logic_score, 0) + 1
  WHERE LOWER(u.email) = v_host
  RETURNING u.logic_score INTO v_host_score;
  RETURN COALESCE(v_host_score, 0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.increment_post_view(p_post_id TEXT)
RETURNS INT AS $$
DECLARE
  v_viewer TEXT := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_author TEXT;
  v_views INT := 0;
BEGIN
  IF NULLIF(TRIM(COALESCE(p_post_id, '')), '') IS NULL THEN RETURN 0; END IF;
  UPDATE public.media_posts
  SET views = COALESCE(views, 0) + 1
  WHERE id::TEXT = p_post_id
  RETURNING views, LOWER(author_email) INTO v_views, v_author;
  IF v_author IS NOT NULL AND to_regclass('public.creator_view_events') IS NOT NULL THEN
    INSERT INTO public.creator_view_events (content_type, content_id, author_email, viewer_email, viewed_at)
    VALUES ('post', p_post_id, v_author, NULLIF(v_viewer, ''), NOW());
  END IF;
  RETURN COALESCE(v_views, 0);
EXCEPTION WHEN OTHERS THEN
  RETURN COALESCE(v_views, 0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_set_user_points(p_target_email TEXT, p_points INT)
RETURNS INT AS $$
DECLARE
  v_target TEXT := LOWER(TRIM(COALESCE(p_target_email, '')));
  v_next INT := COALESCE(p_points, 0);
BEGIN
  IF NOT public.is_app_admin() THEN RAISE EXCEPTION 'Nur für Admins erlaubt' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('app.allow_protected_user_update', 'on', true);
  UPDATE public.users u
  SET logic_score = v_next
  WHERE LOWER(u.email) = v_target
  RETURNING u.logic_score INTO v_next;
  RETURN COALESCE(v_next, 0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.increment_my_login_count() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_my_feed_feedback_done(INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.award_my_points(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_creator_milestone_points(TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.redeem_creator_reward_points(INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.transfer_live_support_points(TEXT, INT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.award_stream_like_point(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_post_view(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_set_user_points(TEXT, INT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.increment_my_login_count() TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_my_feed_feedback_done(INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.award_my_points(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_creator_milestone_points(TEXT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_creator_reward_points(INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_live_support_points(TEXT, INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.award_stream_like_point(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.increment_post_view(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_points(TEXT, INT) TO authenticated;

-- ============================================================================
-- Punkt 50: Schutz-Trigger für Kontaktaufnahme durch Nicht-Studierende in DMs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_non_student_dm_privacy()
RETURNS TRIGGER AS $$
DECLARE
  v_sender RECORD;
  v_recipient RECORD;
  v_sender_is_student BOOLEAN := false;
  v_recipient_is_student BOOLEAN := false;
BEGIN
  SELECT account_type, is_verified_student INTO v_sender
  FROM public.users
  WHERE LOWER(email) = LOWER(NEW.sender_email)
  LIMIT 1;

  IF FOUND THEN
    v_sender_is_student := (COALESCE(v_sender.is_verified_student, false) AND COALESCE(v_sender.account_type, 'student') <> 'non_student');
  ELSE
    v_sender_is_student := (LOWER(COALESCE(NEW.sender_email, '')) LIKE '%.ac.at');
  END IF;

  SELECT account_type, is_verified_student, allow_non_student_contact INTO v_recipient
  FROM public.users
  WHERE LOWER(email) = LOWER(NEW.recipient_email)
  LIMIT 1;

  IF FOUND THEN
    v_recipient_is_student := (COALESCE(v_recipient.is_verified_student, false) AND COALESCE(v_recipient.account_type, 'student') <> 'non_student');
    IF NOT v_sender_is_student AND v_recipient_is_student AND COALESCE(v_recipient.allow_non_student_contact, true) = false THEN
      RAISE EXCEPTION 'Kontaktaufnahme blockiert: Dieser studierende Nutzer erlaubt keine Direktnachrichten von Nicht-Studierenden.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DO $$
BEGIN
  IF to_regclass('public.direct_messages') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_enforce_non_student_dm_privacy ON public.direct_messages';
    EXECUTE 'CREATE TRIGGER trg_enforce_non_student_dm_privacy BEFORE INSERT ON public.direct_messages FOR EACH ROW EXECUTE FUNCTION public.enforce_non_student_dm_privacy()';
  END IF;
END $$;

-- ============================================================================
-- Punkt 51: Datenschutz-Steuerung für Ausspielung studentischer Beiträge an Nicht-Studierende
-- ============================================================================

CREATE OR REPLACE FUNCTION public.can_viewer_see_author_posts(p_author_email TEXT, p_viewer_email TEXT)
RETURNS BOOLEAN AS $$
DECLARE
  v_author RECORD;
  v_viewer RECORD;
  v_author_is_student BOOLEAN := false;
  v_viewer_is_student BOOLEAN := false;
  v_viewer_lower TEXT := LOWER(TRIM(COALESCE(p_viewer_email, '')));
  v_author_lower TEXT := LOWER(TRIM(COALESCE(p_author_email, '')));
BEGIN
  IF v_author_lower = '' OR v_viewer_lower = v_author_lower THEN RETURN true; END IF;
  IF public.is_app_admin(v_viewer_lower) THEN RETURN true; END IF;

  IF v_viewer_lower <> '' THEN
    SELECT account_type, is_verified_student INTO v_viewer
    FROM public.users
    WHERE LOWER(email) = v_viewer_lower
    LIMIT 1;
    IF FOUND THEN
      v_viewer_is_student := (COALESCE(v_viewer.is_verified_student, false) AND COALESCE(v_viewer.account_type, 'student') <> 'non_student');
    ELSE
      v_viewer_is_student := (v_viewer_lower LIKE '%.ac.at');
    END IF;
  END IF;

  IF v_viewer_is_student THEN RETURN true; END IF;

  SELECT account_type, is_verified_student, allow_non_student_posts INTO v_author
  FROM public.users
  WHERE LOWER(email) = v_author_lower
  LIMIT 1;

  IF FOUND THEN
    v_author_is_student := (COALESCE(v_author.is_verified_student, false) AND COALESCE(v_author.account_type, 'student') <> 'non_student');
    IF v_author_is_student AND COALESCE(v_author.allow_non_student_posts, true) = false THEN
      RETURN false;
    END IF;
  END IF;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DO $$
DECLARE
  v_rls_enabled BOOLEAN := false;
BEGIN
  IF to_regclass('public.media_posts') IS NOT NULL THEN
    SELECT relrowsecurity INTO v_rls_enabled FROM pg_class WHERE oid = 'public.media_posts'::regclass;

    IF NOT COALESCE(v_rls_enabled, false) THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'media_posts' AND cmd IN ('SELECT', 'ALL')) THEN
        EXECUTE 'CREATE POLICY "media_posts_authenticated_select" ON public.media_posts FOR SELECT TO authenticated USING (true)';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'media_posts' AND cmd IN ('INSERT', 'ALL')) THEN
        EXECUTE 'CREATE POLICY "media_posts_authenticated_insert" ON public.media_posts FOR INSERT TO authenticated WITH CHECK (LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> ''email'', '''')))';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'media_posts' AND cmd IN ('UPDATE', 'ALL')) THEN
        EXECUTE 'CREATE POLICY "media_posts_authenticated_update" ON public.media_posts FOR UPDATE TO authenticated USING (true) WITH CHECK (true)';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'media_posts' AND cmd IN ('DELETE', 'ALL')) THEN
        EXECUTE 'CREATE POLICY "media_posts_authenticated_delete" ON public.media_posts FOR DELETE TO authenticated USING (LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> ''email'', '''')))';
      END IF;
      EXECUTE 'ALTER TABLE public.media_posts ENABLE ROW LEVEL SECURITY';
    END IF;

    EXECUTE 'DROP POLICY IF EXISTS "media_posts_non_student_privacy" ON public.media_posts';
    EXECUTE 'CREATE POLICY "media_posts_non_student_privacy" ON public.media_posts AS RESTRICTIVE FOR SELECT TO authenticated USING (public.can_viewer_see_author_posts(author_email, COALESCE(auth.jwt() ->> ''email'', '''')))';
  END IF;
END $$;

-- Tabelle für Follow-Beziehungen (Studierende dürfen auch Nicht-Studierenden folgen)
CREATE TABLE IF NOT EXISTS public.follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_email TEXT NOT NULL,
  following_email TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (follower_email, following_email)
);

CREATE INDEX IF NOT EXISTS idx_follows_follower ON public.follows (LOWER(follower_email));
CREATE INDEX IF NOT EXISTS idx_follows_following ON public.follows (LOWER(following_email));

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "follows_select" ON public.follows;
CREATE POLICY "follows_select" ON public.follows FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "follows_insert" ON public.follows;
CREATE POLICY "follows_insert" ON public.follows FOR INSERT TO authenticated WITH CHECK (
  LOWER(follower_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "follows_delete" ON public.follows;
CREATE POLICY "follows_delete" ON public.follows FOR DELETE TO authenticated USING (
  LOWER(follower_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

-- Tabelle für Live-Treffen (Auto-Cleanup nach max 3 Std)
CREATE TABLE IF NOT EXISTS live_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  category TEXT NOT NULL,
  location TEXT NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE DEFAULT (NOW() + INTERVAL '3 hours'),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Automatischer Trigger, der bei Registrierung einen User-Datensatz anlegt (Studierende .ac.at & Nicht-Studierende)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_is_ac_at BOOLEAN;
  v_meta_type TEXT;
  v_is_student BOOLEAN;
  v_account_type TEXT;
  v_uni TEXT;
  v_full_name TEXT;
  v_username TEXT;
BEGIN
  v_is_ac_at := LOWER(COALESCE(NEW.email, '')) LIKE '%.ac.at';
  v_meta_type := LOWER(COALESCE(NEW.raw_user_meta_data ->> 'account_type', ''));
  v_is_student := (v_is_ac_at AND v_meta_type <> 'non_student');
  v_account_type := CASE WHEN v_is_student THEN 'student' ELSE 'non_student' END;
  v_uni := CASE
    WHEN v_is_student THEN COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data ->> 'university'), ''), 'Universität Wien')
    ELSE 'Community / Nicht-Studierend'
  END;
  v_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''), split_part(NEW.email, '@', 1));
  v_username := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data ->> 'username'), ''), split_part(NEW.email, '@', 1));

  INSERT INTO public.users (email, username, full_name, university, account_type, is_verified_student)
  VALUES (NEW.email, v_username, v_full_name, v_uni, v_account_type, v_is_student)
  ON CONFLICT (email) DO UPDATE SET
    full_name = COALESCE(NULLIF(public.users.full_name, ''), EXCLUDED.full_name),
    account_type = EXCLUDED.account_type,
    is_verified_student = EXCLUDED.is_verified_student;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- Punkt 26: Integrierter Campus-Event-Kalender (campus_events)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.campus_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Campus-Party',
  university TEXT NOT NULL DEFAULT 'Alle Wiener Unis',
  location TEXT DEFAULT '',
  start_time TIMESTAMP WITH TIME ZONE NOT NULL,
  description TEXT DEFAULT '',
  creator_email TEXT NOT NULL,
  attendees_count INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE public.campus_events ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'Campus-Party';
ALTER TABLE public.campus_events ADD COLUMN IF NOT EXISTS university TEXT DEFAULT 'Alle Wiener Unis';
ALTER TABLE public.campus_events ADD COLUMN IF NOT EXISTS location TEXT DEFAULT '';
ALTER TABLE public.campus_events ADD COLUMN IF NOT EXISTS start_time TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.campus_events ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';
ALTER TABLE public.campus_events ADD COLUMN IF NOT EXISTS creator_email TEXT;
ALTER TABLE public.campus_events ADD COLUMN IF NOT EXISTS attendees_count INT DEFAULT 1;
ALTER TABLE public.campus_events ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_campus_events_start_time ON public.campus_events (start_time ASC);

ALTER TABLE public.campus_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "campus_events_select" ON public.campus_events;
CREATE POLICY "campus_events_select" ON public.campus_events FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "campus_events_insert" ON public.campus_events;
CREATE POLICY "campus_events_insert" ON public.campus_events FOR INSERT TO authenticated WITH CHECK (
  LOWER(creator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "campus_events_update" ON public.campus_events;
CREATE POLICY "campus_events_update" ON public.campus_events FOR UPDATE TO authenticated USING (
  LOWER(creator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
) WITH CHECK (
  LOWER(creator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "campus_events_delete" ON public.campus_events;
CREATE POLICY "campus_events_delete" ON public.campus_events FOR DELETE TO authenticated USING (
  LOWER(creator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

-- ============================================================================
-- Punkt 36: Moderations-Log für gemeldete Beiträge und Kommentare
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.moderation_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id TEXT NOT NULL,
  post_id TEXT,
  reported_author_email TEXT NOT NULL,
  reporter_email TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('hate_speech', 'harassment', 'spam', 'inappropriate', 'misinformation', 'other')),
  details TEXT,
  content_snapshot TEXT,
  content_media_url TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved', 'dismissed')),
  resolution_action TEXT,
  admin_note TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moderation_reports_status ON public.moderation_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_moderation_reports_target ON public.moderation_reports (target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_moderation_reports_reporter ON public.moderation_reports (reporter_email);

CREATE TABLE IF NOT EXISTS public.moderation_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID REFERENCES public.moderation_reports(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'system')),
  target_id TEXT NOT NULL,
  target_author_email TEXT,
  action TEXT NOT NULL CHECK (action IN ('reported', 'status_changed', 'content_deleted', 'report_resolved', 'report_dismissed', 'note_updated')),
  previous_status TEXT,
  new_status TEXT,
  actor_email TEXT NOT NULL,
  note TEXT,
  content_snapshot TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moderation_logs_created_at ON public.moderation_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_moderation_logs_report_id ON public.moderation_logs (report_id);

ALTER TABLE public.moderation_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.moderation_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "moderation_reports_select" ON public.moderation_reports;
CREATE POLICY "moderation_reports_select" ON public.moderation_reports FOR SELECT TO authenticated USING (
  LOWER(reporter_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "moderation_reports_insert" ON public.moderation_reports;
CREATE POLICY "moderation_reports_insert" ON public.moderation_reports FOR INSERT TO authenticated WITH CHECK (
  LOWER(reporter_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "moderation_reports_admin_update" ON public.moderation_reports;
CREATE POLICY "moderation_reports_admin_update" ON public.moderation_reports FOR UPDATE TO authenticated USING (
  public.is_app_admin()
) WITH CHECK (
  public.is_app_admin()
);

DROP POLICY IF EXISTS "moderation_reports_admin_delete" ON public.moderation_reports;
CREATE POLICY "moderation_reports_admin_delete" ON public.moderation_reports FOR DELETE TO authenticated USING (
  public.is_app_admin()
);

DROP POLICY IF EXISTS "moderation_logs_admin_select" ON public.moderation_logs;
CREATE POLICY "moderation_logs_admin_select" ON public.moderation_logs FOR SELECT TO authenticated USING (
  public.is_app_admin()
);

DROP POLICY IF EXISTS "moderation_logs_insert" ON public.moderation_logs;
CREATE POLICY "moderation_logs_insert" ON public.moderation_logs FOR INSERT TO authenticated WITH CHECK (
  (action = 'reported' AND LOWER(actor_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')))
  OR public.is_app_admin()
);

-- ============================================================================
-- Punkt 39: Job- und Praktikumsbörse für Studierende
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.campus_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  job_type TEXT NOT NULL CHECK (job_type IN ('internship', 'working_student', 'part_time', 'full_time', 'research', 'tutoring')),
  category TEXT NOT NULL DEFAULT 'IT & Tech',
  university_focus TEXT NOT NULL DEFAULT 'Alle Wiener Unis',
  location TEXT NOT NULL,
  work_mode TEXT NOT NULL DEFAULT 'hybrid' CHECK (work_mode IN ('onsite', 'hybrid', 'remote')),
  compensation TEXT,
  hours_per_week TEXT,
  description TEXT NOT NULL,
  requirements TEXT,
  application_url TEXT,
  contact_email TEXT,
  author_email TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  expires_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_campus_jobs_active_created ON public.campus_jobs (is_active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_campus_jobs_type ON public.campus_jobs (job_type);
CREATE INDEX IF NOT EXISTS idx_campus_jobs_author ON public.campus_jobs (author_email);

CREATE TABLE IF NOT EXISTS public.campus_job_bookmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.campus_jobs(id) ON DELETE CASCADE,
  user_email TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (job_id, user_email)
);

CREATE INDEX IF NOT EXISTS idx_campus_job_bookmarks_user ON public.campus_job_bookmarks (user_email, created_at DESC);

ALTER TABLE public.campus_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campus_job_bookmarks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "campus_jobs_select" ON public.campus_jobs;
CREATE POLICY "campus_jobs_select" ON public.campus_jobs FOR SELECT TO authenticated USING (
  is_active = true
  OR LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "campus_jobs_insert" ON public.campus_jobs;
CREATE POLICY "campus_jobs_insert" ON public.campus_jobs FOR INSERT TO authenticated WITH CHECK (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "campus_jobs_update" ON public.campus_jobs;
CREATE POLICY "campus_jobs_update" ON public.campus_jobs FOR UPDATE TO authenticated USING (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
) WITH CHECK (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "campus_jobs_delete" ON public.campus_jobs;
CREATE POLICY "campus_jobs_delete" ON public.campus_jobs FOR DELETE TO authenticated USING (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "campus_job_bookmarks_select" ON public.campus_job_bookmarks;
CREATE POLICY "campus_job_bookmarks_select" ON public.campus_job_bookmarks FOR SELECT TO authenticated USING (LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));
DROP POLICY IF EXISTS "campus_job_bookmarks_insert" ON public.campus_job_bookmarks;
CREATE POLICY "campus_job_bookmarks_insert" ON public.campus_job_bookmarks FOR INSERT TO authenticated WITH CHECK (LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));
DROP POLICY IF EXISTS "campus_job_bookmarks_delete" ON public.campus_job_bookmarks;
CREATE POLICY "campus_job_bookmarks_delete" ON public.campus_job_bookmarks FOR DELETE TO authenticated USING (LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));

-- ============================================================================
-- Punkt 40: Uni-Mensa-Speiseplan-Integration
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.mensa_menus (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  university TEXT NOT NULL,
  mensa_name TEXT NOT NULL,
  menu_date DATE NOT NULL,
  dish_title TEXT NOT NULL,
  dish_description TEXT,
  diet_type TEXT NOT NULL DEFAULT 'classic' CHECK (diet_type IN ('classic', 'veggie', 'vegan', 'soup', 'dessert')),
  price_student TEXT,
  allergens TEXT,
  author_email TEXT NOT NULL,
  is_official BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mensa_menus_date_uni ON public.mensa_menus (menu_date, university, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mensa_menus_author ON public.mensa_menus (author_email);

CREATE TABLE IF NOT EXISTS public.mensa_menu_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id UUID NOT NULL REFERENCES public.mensa_menus(id) ON DELETE CASCADE,
  user_email TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (menu_id, user_email)
);

CREATE INDEX IF NOT EXISTS idx_mensa_menu_votes_menu ON public.mensa_menu_votes (menu_id);

ALTER TABLE public.mensa_menus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mensa_menu_votes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mensa_menus_select" ON public.mensa_menus;
CREATE POLICY "mensa_menus_select" ON public.mensa_menus FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "mensa_menus_insert" ON public.mensa_menus;
CREATE POLICY "mensa_menus_insert" ON public.mensa_menus FOR INSERT TO authenticated WITH CHECK (LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));

DROP POLICY IF EXISTS "mensa_menus_update" ON public.mensa_menus;
CREATE POLICY "mensa_menus_update" ON public.mensa_menus FOR UPDATE TO authenticated USING (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
) WITH CHECK (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "mensa_menus_delete" ON public.mensa_menus;
CREATE POLICY "mensa_menus_delete" ON public.mensa_menus FOR DELETE TO authenticated USING (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "mensa_menu_votes_select" ON public.mensa_menu_votes;
CREATE POLICY "mensa_menu_votes_select" ON public.mensa_menu_votes FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "mensa_menu_votes_insert" ON public.mensa_menu_votes;
CREATE POLICY "mensa_menu_votes_insert" ON public.mensa_menu_votes FOR INSERT TO authenticated WITH CHECK (LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));
DROP POLICY IF EXISTS "mensa_menu_votes_delete" ON public.mensa_menu_votes;
CREATE POLICY "mensa_menu_votes_delete" ON public.mensa_menu_votes FOR DELETE TO authenticated USING (LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')));

-- ============================================================================
-- Punkt 41: Lernpartner-Matching-Modul (Study Buddy Finder)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.study_buddy_profiles (
  user_email TEXT PRIMARY KEY,
  university TEXT NOT NULL DEFAULT 'Universität Wien',
  study_program TEXT NOT NULL,
  semester INT,
  subjects TEXT NOT NULL DEFAULT '',
  learning_style TEXT NOT NULL DEFAULT 'mixed' CHECK (learning_style IN ('pomodoro', 'quiet_bib', 'discussion', 'online_call', 'mixed')),
  availability TEXT NOT NULL DEFAULT 'flexible' CHECK (availability IN ('mornings', 'afternoons', 'evenings', 'weekends', 'flexible')),
  preferred_location TEXT,
  goal_note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_buddy_profiles_active_uni ON public.study_buddy_profiles (is_active, university, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.study_buddy_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_email TEXT NOT NULL,
  target_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  intro_message TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (requester_email, target_email)
);

CREATE INDEX IF NOT EXISTS idx_study_buddy_matches_requester ON public.study_buddy_matches (requester_email, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_buddy_matches_target ON public.study_buddy_matches (target_email, status, created_at DESC);

ALTER TABLE public.study_buddy_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_buddy_matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "study_buddy_profiles_select" ON public.study_buddy_profiles;
CREATE POLICY "study_buddy_profiles_select" ON public.study_buddy_profiles FOR SELECT TO authenticated USING (
  is_active = true
  OR LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "study_buddy_profiles_insert" ON public.study_buddy_profiles;
CREATE POLICY "study_buddy_profiles_insert" ON public.study_buddy_profiles FOR INSERT TO authenticated WITH CHECK (
  LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "study_buddy_profiles_update" ON public.study_buddy_profiles;
CREATE POLICY "study_buddy_profiles_update" ON public.study_buddy_profiles FOR UPDATE TO authenticated USING (
  LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
) WITH CHECK (
  LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "study_buddy_profiles_delete" ON public.study_buddy_profiles;
CREATE POLICY "study_buddy_profiles_delete" ON public.study_buddy_profiles FOR DELETE TO authenticated USING (
  LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "study_buddy_matches_select" ON public.study_buddy_matches;
CREATE POLICY "study_buddy_matches_select" ON public.study_buddy_matches FOR SELECT TO authenticated USING (
  LOWER(requester_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(target_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "study_buddy_matches_insert" ON public.study_buddy_matches;
CREATE POLICY "study_buddy_matches_insert" ON public.study_buddy_matches FOR INSERT TO authenticated WITH CHECK (
  LOWER(requester_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "study_buddy_matches_update" ON public.study_buddy_matches;
CREATE POLICY "study_buddy_matches_update" ON public.study_buddy_matches FOR UPDATE TO authenticated USING (
  LOWER(requester_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(target_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
) WITH CHECK (
  LOWER(requester_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(target_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "study_buddy_matches_delete" ON public.study_buddy_matches;
CREATE POLICY "study_buddy_matches_delete" ON public.study_buddy_matches FOR DELETE TO authenticated USING (
  LOWER(requester_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(target_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

-- ============================================================================
-- Punkt 43: Statistiken-Dashboard für Content Creators (Aufrufe über Zeit)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.creator_view_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type TEXT NOT NULL CHECK (content_type IN ('post', 'live')),
  content_id TEXT NOT NULL,
  author_email TEXT NOT NULL,
  viewer_email TEXT,
  viewed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_creator_view_events_author_date ON public.creator_view_events (author_email, viewed_at DESC);
CREATE INDEX IF NOT EXISTS idx_creator_view_events_content ON public.creator_view_events (content_type, content_id);

ALTER TABLE public.creator_view_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "creator_view_events_select" ON public.creator_view_events;
CREATE POLICY "creator_view_events_select" ON public.creator_view_events FOR SELECT TO authenticated USING (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "creator_view_events_insert" ON public.creator_view_events;
CREATE POLICY "creator_view_events_insert" ON public.creator_view_events FOR INSERT TO authenticated WITH CHECK (
  viewer_email IS NULL OR LOWER(viewer_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

-- ============================================================================
-- Punkt 44: Audio-Only / Podcast-Raum im Live-Bereich
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.live_streams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_email TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '💬 Plaudern',
  location TEXT DEFAULT 'Uni Wien',
  stream_url TEXT DEFAULT 'active',
  current_frame TEXT,
  viewers_count INT NOT NULL DEFAULT 1,
  likes_count INT NOT NULL DEFAULT 0,
  status TEXT DEFAULT 'active',
  is_ended BOOLEAN DEFAULT false,
  stream_mode TEXT NOT NULL DEFAULT 'video',
  podcast_topic TEXT,
  expires_at TIMESTAMP WITH TIME ZONE DEFAULT (NOW() + INTERVAL '12 hours'),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE public.live_streams ADD COLUMN IF NOT EXISTS stream_mode TEXT NOT NULL DEFAULT 'video';
ALTER TABLE public.live_streams ADD COLUMN IF NOT EXISTS podcast_topic TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'live_streams_stream_mode_check') THEN
    ALTER TABLE public.live_streams ADD CONSTRAINT live_streams_stream_mode_check CHECK (stream_mode IN ('video', 'audio'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_live_streams_mode_created ON public.live_streams (stream_mode, created_at DESC);

CREATE TABLE IF NOT EXISTS public.live_podcast_speakers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_id TEXT NOT NULL,
  host_email TEXT NOT NULL,
  speaker_email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'speaker' CHECK (role IN ('host', 'co_host', 'speaker', 'listener')),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'on_stage', 'muted', 'removed')),
  is_muted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (stream_id, speaker_email)
);

CREATE INDEX IF NOT EXISTS idx_live_podcast_speakers_stream ON public.live_podcast_speakers (stream_id, status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_live_podcast_speakers_user ON public.live_podcast_speakers (speaker_email);

ALTER TABLE public.live_podcast_speakers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "live_podcast_speakers_select" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_select" ON public.live_podcast_speakers FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "live_podcast_speakers_insert" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_insert" ON public.live_podcast_speakers FOR INSERT TO authenticated WITH CHECK (
  LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "live_podcast_speakers_update" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_update" ON public.live_podcast_speakers FOR UPDATE TO authenticated USING (
  LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
) WITH CHECK (
  LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "live_podcast_speakers_delete" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_delete" ON public.live_podcast_speakers FOR DELETE TO authenticated USING (
  LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

-- ============================================================================
-- Punkt 60 & 61: Streamer-Mail-Benachrichtigung + durchsuchbare Straf-Datenbank
-- ============================================================================

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.live_stream_moderations (
  id TEXT PRIMARY KEY,
  case_number TEXT NOT NULL,
  stream_id TEXT NOT NULL,
  host_email TEXT NOT NULL,
  moderator_email TEXT NOT NULL,
  target_email TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('mute', 'timeout', 'ban')),
  duration_minutes INT,
  duration_months INT,
  is_permanent BOOLEAN NOT NULL DEFAULT false,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  revoked_by TEXT,
  revoked_at TIMESTAMP WITH TIME ZONE,
  revoke_reason TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP WITH TIME ZONE
);

ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS case_number TEXT;
ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS duration_minutes INT;
ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS duration_months INT;
ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS is_permanent BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS revoked_by TEXT;
ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS revoke_reason TEXT;
ALTER TABLE public.live_stream_moderations ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_live_mod_host ON public.live_stream_moderations (host_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_mod_host_type_created ON public.live_stream_moderations (host_email, action_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_mod_target ON public.live_stream_moderations (target_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_mod_case ON public.live_stream_moderations (case_number);

ALTER TABLE public.live_stream_moderations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "live_stream_moderations_select" ON public.live_stream_moderations;
CREATE POLICY "live_stream_moderations_select" ON public.live_stream_moderations FOR SELECT TO authenticated USING (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(target_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "live_stream_moderations_insert" ON public.live_stream_moderations;
CREATE POLICY "live_stream_moderations_insert" ON public.live_stream_moderations FOR INSERT TO authenticated WITH CHECK (
  LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "live_stream_moderations_update" ON public.live_stream_moderations;
CREATE POLICY "live_stream_moderations_update" ON public.live_stream_moderations FOR UPDATE TO authenticated USING (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
) WITH CHECK (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

-- Geschützte Mail-Konfiguration (RLS aktiv, kein Client-Zugriff – nur SQL-Admin / Trigger)
CREATE TABLE IF NOT EXISTS public.moderation_mail_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  from_email TEXT NOT NULL DEFAULT 'PURE LOGIC Campus <onboarding@resend.dev>',
  resend_api_key TEXT,
  webhook_url TEXT,
  webhook_token TEXT,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

INSERT INTO public.moderation_mail_settings (id, is_enabled, from_email)
VALUES (1, false, 'PURE LOGIC Campus <onboarding@resend.dev>')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.moderation_mail_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.streamer_moderation_email_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  moderation_id TEXT,
  case_number TEXT NOT NULL,
  stream_id TEXT NOT NULL,
  host_email TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  moderator_email TEXT NOT NULL,
  target_email TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('mute', 'timeout', 'ban')),
  duration_label TEXT NOT NULL,
  reason TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  body_html TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'queued', 'sent', 'failed')),
  delivery_provider TEXT,
  provider_message_id TEXT,
  error_message TEXT,
  sent_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (case_number, recipient_email)
);

CREATE INDEX IF NOT EXISTS idx_streamer_mod_mail_host ON public.streamer_moderation_email_notifications (host_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_streamer_mod_mail_status ON public.streamer_moderation_email_notifications (delivery_status, created_at DESC);

CREATE OR REPLACE FUNCTION public.protect_sent_moderation_mail()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.delivery_status = 'sent' AND NEW.delivery_status <> 'sent' THEN
    NEW.delivery_status := OLD.delivery_status;
    NEW.delivery_provider := COALESCE(OLD.delivery_provider, NEW.delivery_provider);
    NEW.provider_message_id := COALESCE(OLD.provider_message_id, NEW.provider_message_id);
    NEW.sent_at := COALESCE(OLD.sent_at, NEW.sent_at);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_sent_moderation_mail ON public.streamer_moderation_email_notifications;
CREATE TRIGGER trg_protect_sent_moderation_mail
  BEFORE UPDATE ON public.streamer_moderation_email_notifications
  FOR EACH ROW EXECUTE FUNCTION public.protect_sent_moderation_mail();

CREATE OR REPLACE FUNCTION public.enqueue_streamer_moderation_email()
RETURNS TRIGGER AS $$
DECLARE
  v_recipient TEXT;
  v_action_label TEXT;
  v_duration_label TEXT;
  v_subject TEXT;
  v_body TEXT;
  v_html TEXT;
  v_case_no TEXT;
  v_settings RECORD;
  v_has_pg_net BOOLEAN := false;
  v_req_id BIGINT;
  v_status TEXT := 'queued';
  v_provider TEXT := 'sql_queue';
  v_err TEXT := NULL;
  v_sent_at TIMESTAMP WITH TIME ZONE := NULL;
BEGIN
  SELECT u.email INTO v_recipient FROM public.users u WHERE LOWER(u.email) = LOWER(NEW.host_email) LIMIT 1;
  v_recipient := LOWER(COALESCE(NULLIF(TRIM(v_recipient), ''), NEW.host_email));
  v_case_no := COALESCE(NULLIF(TRIM(NEW.case_number), ''), NEW.id);

  v_action_label := CASE NEW.action_type WHEN 'ban' THEN 'Stream-Bann' WHEN 'timeout' THEN 'Stream-Timeout' ELSE 'Chat-Mute' END;
  IF NEW.action_type = 'ban' THEN
    IF COALESCE(NEW.is_permanent, false) THEN v_duration_label := 'Permanent (dauerhaft)';
    ELSE v_duration_label := COALESCE(NEW.duration_months, 1)::TEXT || CASE WHEN COALESCE(NEW.duration_months, 1) = 1 THEN ' Monat' ELSE ' Monate' END;
    END IF;
  ELSE
    v_duration_label := COALESCE(NEW.duration_minutes, 10)::TEXT || ' Minuten';
  END IF;

  v_subject := '[PURE LOGIC] Moderationsaktion (' || v_action_label || ') • Fall ' || v_case_no;
  v_body :=
    'Hallo,' || E'\n\n' ||
    'in deinem Live-Stream wurde eine Moderations-/Strafaktion durchgeführt:' || E'\n' ||
    '- Aktion: ' || v_action_label || E'\n' ||
    '- Dauer: ' || v_duration_label || E'\n' ||
    '- Fallnummer: ' || v_case_no || E'\n' ||
    '- Betroffener Zuschauer: ' || NEW.target_email || E'\n' ||
    '- Ausgeführt von: ' || NEW.moderator_email || E'\n' ||
    '- Begründung: ' || NEW.reason || E'\n' ||
    '- Zeitpunkt: ' || TO_CHAR(COALESCE(NEW.created_at, NOW()) AT TIME ZONE 'Europe/Vienna', 'DD.MM.YYYY HH24:MI') || ' Uhr' || E'\n\n' ||
    'Viele Grüße' || E'\n' || 'Dein PURE LOGIC Campus-Team';

  v_html := '<div style="font-family:Arial,sans-serif;max-width:560px;background:#0f172a;color:#f8fafc;padding:18px;border-radius:12px;">' ||
    '<h2 style="margin:0 0 10px;">' || v_action_label || ' protokolliert</h2>' ||
    '<p><strong>Fallnummer:</strong> ' || v_case_no || '<br>' ||
    '<strong>Dauer:</strong> ' || v_duration_label || '<br>' ||
    '<strong>Betroffener:</strong> ' || NEW.target_email || '<br>' ||
    '<strong>Ausgeführt von:</strong> ' || NEW.moderator_email || '<br>' ||
    '<strong>Grund:</strong> ' || NEW.reason || '</p></div>';

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid
    WHERE n.nspname = 'net' AND p.proname = 'http_post'
  ) INTO v_has_pg_net;

  SELECT * INTO v_settings FROM public.moderation_mail_settings WHERE id = 1 LIMIT 1;

  IF v_has_pg_net AND COALESCE(v_settings.is_enabled, false) THEN
    IF NULLIF(TRIM(v_settings.resend_api_key), '') IS NOT NULL THEN
      BEGIN
        EXECUTE 'SELECT net.http_post($1, $2, $3, $4, $5)' INTO v_req_id USING
          'https://api.resend.com/emails',
          jsonb_build_object('from', v_settings.from_email, 'to', jsonb_build_array(v_recipient), 'subject', v_subject, 'text', v_body, 'html', v_html),
          '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_settings.resend_api_key),
          5000;
        v_status := 'sent'; v_provider := 'pg_net_resend'; v_sent_at := NOW();
      EXCEPTION WHEN OTHERS THEN
        v_status := 'queued'; v_provider := 'sql_queue'; v_err := SQLERRM;
      END;
    ELSIF NULLIF(TRIM(v_settings.webhook_url), '') IS NOT NULL THEN
      BEGIN
        EXECUTE 'SELECT net.http_post($1, $2, $3, $4, $5)' INTO v_req_id USING
          v_settings.webhook_url,
          jsonb_build_object('from', v_settings.from_email, 'to', v_recipient, 'subject', v_subject, 'text', v_body, 'html', v_html, 'caseNumber', v_case_no),
          '{}'::jsonb,
          CASE WHEN NULLIF(TRIM(v_settings.webhook_token), '') IS NOT NULL
            THEN jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_settings.webhook_token)
            ELSE jsonb_build_object('Content-Type', 'application/json')
          END,
          5000;
        v_status := 'sent'; v_provider := 'pg_net_webhook'; v_sent_at := NOW();
      EXCEPTION WHEN OTHERS THEN
        v_status := 'queued'; v_provider := 'sql_queue'; v_err := SQLERRM;
      END;
    END IF;
  END IF;

  INSERT INTO public.streamer_moderation_email_notifications (
    moderation_id, case_number, stream_id, host_email, recipient_email,
    moderator_email, target_email, action_type, duration_label, reason,
    subject, body_text, body_html, delivery_status, delivery_provider,
    provider_message_id, error_message, sent_at
  )
  VALUES (
    NEW.id, v_case_no, NEW.stream_id, LOWER(NEW.host_email), v_recipient,
    LOWER(NEW.moderator_email), LOWER(NEW.target_email), NEW.action_type, v_duration_label, NEW.reason,
    v_subject, v_body, v_html, v_status, v_provider,
    CASE WHEN v_req_id IS NOT NULL THEN 'pgnet_' || v_req_id::TEXT ELSE NULL END,
    v_err, v_sent_at
  )
  ON CONFLICT (case_number, recipient_email) DO NOTHING;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_enqueue_streamer_moderation_email ON public.live_stream_moderations;
CREATE TRIGGER trg_enqueue_streamer_moderation_email
  AFTER INSERT ON public.live_stream_moderations
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_streamer_moderation_email();

ALTER TABLE public.streamer_moderation_email_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "streamer_mod_mail_select" ON public.streamer_moderation_email_notifications;
CREATE POLICY "streamer_mod_mail_select" ON public.streamer_moderation_email_notifications FOR SELECT TO authenticated USING (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(recipient_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "streamer_mod_mail_insert" ON public.streamer_moderation_email_notifications;
CREATE POLICY "streamer_mod_mail_insert" ON public.streamer_moderation_email_notifications FOR INSERT TO authenticated WITH CHECK (
  LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "streamer_mod_mail_update" ON public.streamer_moderation_email_notifications;
CREATE POLICY "streamer_mod_mail_update" ON public.streamer_moderation_email_notifications FOR UPDATE TO authenticated USING (
  LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
) WITH CHECK (
  LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

-- ============================================================================
-- Punkt 62: Entbannungsanträge für gebannte Zuschauer (Nachricht + Fallnummer)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.live_stream_unban_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sanction_id TEXT,
  case_number TEXT NOT NULL,
  stream_id TEXT,
  host_email TEXT NOT NULL,
  appellant_email TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_unban_appeals_host_status ON public.live_stream_unban_appeals (host_email, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_unban_appeals_appellant ON public.live_stream_unban_appeals (appellant_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_unban_appeals_case ON public.live_stream_unban_appeals (case_number);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_pending_unban_appeal_per_case ON public.live_stream_unban_appeals (LOWER(case_number), LOWER(appellant_email)) WHERE status = 'pending';

ALTER TABLE public.live_stream_unban_appeals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "live_stream_unban_appeals_select" ON public.live_stream_unban_appeals;
CREATE POLICY "live_stream_unban_appeals_select" ON public.live_stream_unban_appeals FOR SELECT TO authenticated USING (
  LOWER(appellant_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "live_stream_unban_appeals_insert" ON public.live_stream_unban_appeals;
CREATE POLICY "live_stream_unban_appeals_insert" ON public.live_stream_unban_appeals FOR INSERT TO authenticated WITH CHECK (
  LOWER(appellant_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "live_stream_unban_appeals_update" ON public.live_stream_unban_appeals;
CREATE POLICY "live_stream_unban_appeals_update" ON public.live_stream_unban_appeals FOR UPDATE TO authenticated USING (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
) WITH CHECK (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

DROP POLICY IF EXISTS "live_stream_unban_appeals_delete" ON public.live_stream_unban_appeals;
CREATE POLICY "live_stream_unban_appeals_delete" ON public.live_stream_unban_appeals FOR DELETE TO authenticated USING (
  (LOWER(appellant_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND status = 'pending')
  OR public.is_app_admin()
);

-- ============================================================================
-- Punkt 45: Feedback-Widget am Ende des Feeds
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.feed_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_email TEXT NOT NULL,
  feed_filter TEXT NOT NULL DEFAULT 'foryou',
  rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  topics TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  comment TEXT NOT NULL DEFAULT '',
  search_query TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feed_feedback_user_email ON public.feed_feedback (LOWER(user_email), created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feed_feedback_created_at ON public.feed_feedback (created_at DESC);

ALTER TABLE public.feed_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "feed_feedback_insert" ON public.feed_feedback;
CREATE POLICY "feed_feedback_insert" ON public.feed_feedback FOR INSERT TO authenticated WITH CHECK (
  LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "feed_feedback_select" ON public.feed_feedback;
CREATE POLICY "feed_feedback_select" ON public.feed_feedback FOR SELECT TO authenticated USING (
  LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR public.is_app_admin()
);

-- ============================================================================
-- Punkt 33: Umfragen in Beiträgen & Stories (campus_polls & campus_poll_votes)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.campus_polls (
  id TEXT PRIMARY KEY,
  context_type TEXT NOT NULL DEFAULT 'post' CHECK (context_type IN ('post', 'story')),
  target_id TEXT NOT NULL DEFAULT 'feed-general',
  question TEXT NOT NULL,
  options JSONB NOT NULL DEFAULT '[]'::JSONB,
  creator_email TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE public.campus_polls ADD COLUMN IF NOT EXISTS context_type TEXT DEFAULT 'post';
ALTER TABLE public.campus_polls ADD COLUMN IF NOT EXISTS target_id TEXT DEFAULT 'feed-general';
ALTER TABLE public.campus_polls ADD COLUMN IF NOT EXISTS question TEXT;
ALTER TABLE public.campus_polls ADD COLUMN IF NOT EXISTS options JSONB DEFAULT '[]'::JSONB;
ALTER TABLE public.campus_polls ADD COLUMN IF NOT EXISTS creator_email TEXT;
ALTER TABLE public.campus_polls ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();

CREATE INDEX IF NOT EXISTS campus_polls_created_at_idx ON public.campus_polls (created_at DESC);

CREATE TABLE IF NOT EXISTS public.campus_poll_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id TEXT NOT NULL,
  voter_email TEXT NOT NULL,
  option_id TEXT NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE public.campus_poll_votes ADD COLUMN IF NOT EXISTS poll_id TEXT;
ALTER TABLE public.campus_poll_votes ADD COLUMN IF NOT EXISTS voter_email TEXT;
ALTER TABLE public.campus_poll_votes ADD COLUMN IF NOT EXISTS option_id TEXT;
ALTER TABLE public.campus_poll_votes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS campus_poll_votes_poll_voter_uidx
  ON public.campus_poll_votes (poll_id, voter_email);

ALTER TABLE public.campus_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campus_poll_votes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "campus_polls_select_all" ON public.campus_polls;
CREATE POLICY "campus_polls_select_all" ON public.campus_polls FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "campus_polls_insert_own" ON public.campus_polls;
CREATE POLICY "campus_polls_insert_own" ON public.campus_polls FOR INSERT TO authenticated WITH CHECK (
  LOWER(creator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "campus_polls_delete_own" ON public.campus_polls;
CREATE POLICY "campus_polls_delete_own" ON public.campus_polls FOR DELETE TO authenticated USING (
  LOWER(creator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "campus_poll_votes_select_all" ON public.campus_poll_votes;
CREATE POLICY "campus_poll_votes_select_all" ON public.campus_poll_votes FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "campus_poll_votes_insert_own" ON public.campus_poll_votes;
CREATE POLICY "campus_poll_votes_insert_own" ON public.campus_poll_votes FOR INSERT TO authenticated WITH CHECK (
  LOWER(voter_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "campus_poll_votes_update_own" ON public.campus_poll_votes;
CREATE POLICY "campus_poll_votes_update_own" ON public.campus_poll_votes FOR UPDATE TO authenticated USING (
  LOWER(voter_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
) WITH CHECK (
  LOWER(voter_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);