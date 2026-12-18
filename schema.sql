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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_account_type_check') THEN
    ALTER TABLE public.users ADD CONSTRAINT users_account_type_check CHECK (account_type IN ('student', 'non_student'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_account_type ON public.users (account_type, is_verified_student);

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
$$ LANGUAGE plpgsql SECURITY DEFINER;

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
  v_viewer_is_admin BOOLEAN := false;
  v_viewer_lower TEXT := LOWER(TRIM(COALESCE(p_viewer_email, '')));
  v_author_lower TEXT := LOWER(TRIM(COALESCE(p_author_email, '')));
BEGIN
  IF v_author_lower = '' OR v_viewer_lower = v_author_lower THEN
    RETURN true;
  END IF;

  IF v_viewer_lower = 'office@pure-logic.at' OR v_viewer_lower LIKE '%admin%' THEN
    RETURN true;
  END IF;

  IF v_viewer_lower <> '' THEN
    SELECT account_type, is_verified_student, is_admin INTO v_viewer
    FROM public.users
    WHERE LOWER(email) = v_viewer_lower
    LIMIT 1;

    IF FOUND THEN
      v_viewer_is_admin := COALESCE(v_viewer.is_admin, false);
      v_viewer_is_student := (COALESCE(v_viewer.is_verified_student, false) AND COALESCE(v_viewer.account_type, 'student') <> 'non_student');
    ELSE
      v_viewer_is_student := (v_viewer_lower LIKE '%.ac.at');
    END IF;
  END IF;

  IF v_viewer_is_admin OR v_viewer_is_student THEN
    RETURN true;
  END IF;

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
$$ LANGUAGE plpgsql SECURITY DEFINER;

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
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "moderation_reports_insert" ON public.moderation_reports;
CREATE POLICY "moderation_reports_insert" ON public.moderation_reports FOR INSERT TO authenticated WITH CHECK (
  LOWER(reporter_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "moderation_reports_admin_update" ON public.moderation_reports;
CREATE POLICY "moderation_reports_admin_update" ON public.moderation_reports FOR UPDATE TO authenticated USING (
  LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
) WITH CHECK (
  LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "moderation_reports_admin_delete" ON public.moderation_reports;
CREATE POLICY "moderation_reports_admin_delete" ON public.moderation_reports FOR DELETE TO authenticated USING (
  LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "moderation_logs_admin_select" ON public.moderation_logs;
CREATE POLICY "moderation_logs_admin_select" ON public.moderation_logs FOR SELECT TO authenticated USING (
  LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "moderation_logs_insert" ON public.moderation_logs;
CREATE POLICY "moderation_logs_insert" ON public.moderation_logs FOR INSERT TO authenticated WITH CHECK (
  (action = 'reported' AND LOWER(actor_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "campus_jobs_insert" ON public.campus_jobs;
CREATE POLICY "campus_jobs_insert" ON public.campus_jobs FOR INSERT TO authenticated WITH CHECK (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "campus_jobs_update" ON public.campus_jobs;
CREATE POLICY "campus_jobs_update" ON public.campus_jobs FOR UPDATE TO authenticated USING (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
) WITH CHECK (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "campus_jobs_delete" ON public.campus_jobs;
CREATE POLICY "campus_jobs_delete" ON public.campus_jobs FOR DELETE TO authenticated USING (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
) WITH CHECK (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "mensa_menus_delete" ON public.mensa_menus;
CREATE POLICY "mensa_menus_delete" ON public.mensa_menus FOR DELETE TO authenticated USING (
  LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "live_podcast_speakers_update" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_update" ON public.live_podcast_speakers FOR UPDATE TO authenticated USING (
  LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
) WITH CHECK (
  LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "live_podcast_speakers_delete" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_delete" ON public.live_podcast_speakers FOR DELETE TO authenticated USING (
  LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "live_stream_moderations_insert" ON public.live_stream_moderations;
CREATE POLICY "live_stream_moderations_insert" ON public.live_stream_moderations FOR INSERT TO authenticated WITH CHECK (
  LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "live_stream_moderations_update" ON public.live_stream_moderations;
CREATE POLICY "live_stream_moderations_update" ON public.live_stream_moderations FOR UPDATE TO authenticated USING (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
) WITH CHECK (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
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
$$ LANGUAGE plpgsql SECURITY DEFINER;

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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "streamer_mod_mail_insert" ON public.streamer_moderation_email_notifications;
CREATE POLICY "streamer_mod_mail_insert" ON public.streamer_moderation_email_notifications FOR INSERT TO authenticated WITH CHECK (
  LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "streamer_mod_mail_update" ON public.streamer_moderation_email_notifications;
CREATE POLICY "streamer_mod_mail_update" ON public.streamer_moderation_email_notifications FOR UPDATE TO authenticated USING (
  LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
) WITH CHECK (
  LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "live_stream_unban_appeals_insert" ON public.live_stream_unban_appeals;
CREATE POLICY "live_stream_unban_appeals_insert" ON public.live_stream_unban_appeals FOR INSERT TO authenticated WITH CHECK (
  LOWER(appellant_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
);

DROP POLICY IF EXISTS "live_stream_unban_appeals_update" ON public.live_stream_unban_appeals;
CREATE POLICY "live_stream_unban_appeals_update" ON public.live_stream_unban_appeals FOR UPDATE TO authenticated USING (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
) WITH CHECK (
  LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);

DROP POLICY IF EXISTS "live_stream_unban_appeals_delete" ON public.live_stream_unban_appeals;
CREATE POLICY "live_stream_unban_appeals_delete" ON public.live_stream_unban_appeals FOR DELETE TO authenticated USING (
  (LOWER(appellant_email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND status = 'pending')
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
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
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
  OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
  OR EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')) AND u.is_admin = true)
);