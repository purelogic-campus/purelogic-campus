-- Tabelle für verifizierte Campus-Nutzer
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  university TEXT NOT NULL,
  logic_score INT DEFAULT 0,
  is_admin BOOLEAN DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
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

-- Automatischer Trigger, der bei Registrierung einen User-Datensatz anlegt
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.users (email, university)
  VALUES (NEW.email, 'Universität Wien')
  ON CONFLICT (email) DO NOTHING;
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
CREATE POLICY "moderation_reports_select"
  ON public.moderation_reports
  FOR SELECT
  TO authenticated
  USING (
    LOWER(reporter_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "moderation_reports_insert" ON public.moderation_reports;
CREATE POLICY "moderation_reports_insert"
  ON public.moderation_reports
  FOR INSERT
  TO authenticated
  WITH CHECK (
    LOWER(reporter_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );

DROP POLICY IF EXISTS "moderation_reports_admin_update" ON public.moderation_reports;
CREATE POLICY "moderation_reports_admin_update"
  ON public.moderation_reports
  FOR UPDATE
  TO authenticated
  USING (
    LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  )
  WITH CHECK (
    LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "moderation_reports_admin_delete" ON public.moderation_reports;
CREATE POLICY "moderation_reports_admin_delete"
  ON public.moderation_reports
  FOR DELETE
  TO authenticated
  USING (
    LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "moderation_logs_admin_select" ON public.moderation_logs;
CREATE POLICY "moderation_logs_admin_select"
  ON public.moderation_logs
  FOR SELECT
  TO authenticated
  USING (
    LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "moderation_logs_insert" ON public.moderation_logs;
CREATE POLICY "moderation_logs_insert"
  ON public.moderation_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      action = 'reported'
      AND LOWER(actor_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    )
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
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
CREATE POLICY "campus_jobs_select"
  ON public.campus_jobs
  FOR SELECT
  TO authenticated
  USING (
    is_active = true
    OR LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "campus_jobs_insert" ON public.campus_jobs;
CREATE POLICY "campus_jobs_insert"
  ON public.campus_jobs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );

DROP POLICY IF EXISTS "campus_jobs_update" ON public.campus_jobs;
CREATE POLICY "campus_jobs_update"
  ON public.campus_jobs
  FOR UPDATE
  TO authenticated
  USING (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  )
  WITH CHECK (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "campus_jobs_delete" ON public.campus_jobs;
CREATE POLICY "campus_jobs_delete"
  ON public.campus_jobs
  FOR DELETE
  TO authenticated
  USING (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "campus_job_bookmarks_select" ON public.campus_job_bookmarks;
CREATE POLICY "campus_job_bookmarks_select"
  ON public.campus_job_bookmarks
  FOR SELECT
  TO authenticated
  USING (
    LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );

DROP POLICY IF EXISTS "campus_job_bookmarks_insert" ON public.campus_job_bookmarks;
CREATE POLICY "campus_job_bookmarks_insert"
  ON public.campus_job_bookmarks
  FOR INSERT
  TO authenticated
  WITH CHECK (
    LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );

DROP POLICY IF EXISTS "campus_job_bookmarks_delete" ON public.campus_job_bookmarks;
CREATE POLICY "campus_job_bookmarks_delete"
  ON public.campus_job_bookmarks
  FOR DELETE
  TO authenticated
  USING (
    LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );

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
CREATE POLICY "mensa_menus_select"
  ON public.mensa_menus
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "mensa_menus_insert" ON public.mensa_menus;
CREATE POLICY "mensa_menus_insert"
  ON public.mensa_menus
  FOR INSERT
  TO authenticated
  WITH CHECK (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );

DROP POLICY IF EXISTS "mensa_menus_update" ON public.mensa_menus;
CREATE POLICY "mensa_menus_update"
  ON public.mensa_menus
  FOR UPDATE
  TO authenticated
  USING (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  )
  WITH CHECK (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "mensa_menus_delete" ON public.mensa_menus;
CREATE POLICY "mensa_menus_delete"
  ON public.mensa_menus
  FOR DELETE
  TO authenticated
  USING (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "mensa_menu_votes_select" ON public.mensa_menu_votes;
CREATE POLICY "mensa_menu_votes_select"
  ON public.mensa_menu_votes
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "mensa_menu_votes_insert" ON public.mensa_menu_votes;
CREATE POLICY "mensa_menu_votes_insert"
  ON public.mensa_menu_votes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
  );

DROP POLICY IF EXISTS "mensa_menu_votes_delete" ON public.mensa_menu_votes;
CREATE POLICY "mensa_menu_votes_delete"
  ON public.mensa_menu_votes
  FOR DELETE
  TO authenticated
  USING (
    LOWER(user_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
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

CREATE INDEX IF NOT EXISTS idx_creator_view_events_author_date
  ON public.creator_view_events (author_email, viewed_at DESC);

CREATE INDEX IF NOT EXISTS idx_creator_view_events_content
  ON public.creator_view_events (content_type, content_id);

ALTER TABLE public.creator_view_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "creator_view_events_select" ON public.creator_view_events;
CREATE POLICY "creator_view_events_select"
  ON public.creator_view_events
  FOR SELECT
  TO authenticated
  USING (
    LOWER(author_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "creator_view_events_insert" ON public.creator_view_events;
CREATE POLICY "creator_view_events_insert"
  ON public.creator_view_events
  FOR INSERT
  TO authenticated
  WITH CHECK (
    viewer_email IS NULL
    OR LOWER(viewer_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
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

ALTER TABLE public.live_streams
  ADD COLUMN IF NOT EXISTS stream_mode TEXT NOT NULL DEFAULT 'video';

ALTER TABLE public.live_streams
  ADD COLUMN IF NOT EXISTS podcast_topic TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'live_streams_stream_mode_check'
  ) THEN
    ALTER TABLE public.live_streams
      ADD CONSTRAINT live_streams_stream_mode_check
      CHECK (stream_mode IN ('video', 'audio'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_live_streams_mode_created
  ON public.live_streams (stream_mode, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_live_podcast_speakers_stream
  ON public.live_podcast_speakers (stream_id, status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_live_podcast_speakers_user
  ON public.live_podcast_speakers (speaker_email);

ALTER TABLE public.live_podcast_speakers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "live_podcast_speakers_select" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_select"
  ON public.live_podcast_speakers
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "live_podcast_speakers_insert" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_insert"
  ON public.live_podcast_speakers
  FOR INSERT
  TO authenticated
  WITH CHECK (
    LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "live_podcast_speakers_update" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_update"
  ON public.live_podcast_speakers
  FOR UPDATE
  TO authenticated
  USING (
    LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  )
  WITH CHECK (
    LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "live_podcast_speakers_delete" ON public.live_podcast_speakers;
CREATE POLICY "live_podcast_speakers_delete"
  ON public.live_podcast_speakers
  FOR DELETE
  TO authenticated
  USING (
    LOWER(speaker_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

-- ============================================================================
-- Punkt 60: Automatische E-Mail-Benachrichtigung an Streamer nach Moderation
-- ============================================================================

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
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP WITH TIME ZONE
);

ALTER TABLE public.live_stream_moderations
  ADD COLUMN IF NOT EXISTS case_number TEXT;
ALTER TABLE public.live_stream_moderations
  ADD COLUMN IF NOT EXISTS duration_minutes INT;
ALTER TABLE public.live_stream_moderations
  ADD COLUMN IF NOT EXISTS duration_months INT;
ALTER TABLE public.live_stream_moderations
  ADD COLUMN IF NOT EXISTS is_permanent BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.live_stream_moderations
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE public.live_stream_moderations
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_live_mod_host ON public.live_stream_moderations (host_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_mod_target ON public.live_stream_moderations (target_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_mod_case ON public.live_stream_moderations (case_number);

ALTER TABLE public.live_stream_moderations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "live_stream_moderations_select" ON public.live_stream_moderations;
CREATE POLICY "live_stream_moderations_select"
  ON public.live_stream_moderations
  FOR SELECT
  TO authenticated
  USING (
    LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(target_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "live_stream_moderations_insert" ON public.live_stream_moderations;
CREATE POLICY "live_stream_moderations_insert"
  ON public.live_stream_moderations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "live_stream_moderations_update" ON public.live_stream_moderations;
CREATE POLICY "live_stream_moderations_update"
  ON public.live_stream_moderations
  FOR UPDATE
  TO authenticated
  USING (
    LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  )
  WITH CHECK (
    LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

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

CREATE INDEX IF NOT EXISTS idx_streamer_mod_mail_host
  ON public.streamer_moderation_email_notifications (host_email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_streamer_mod_mail_status
  ON public.streamer_moderation_email_notifications (delivery_status, created_at DESC);

CREATE OR REPLACE FUNCTION public.enqueue_streamer_moderation_email()
RETURNS TRIGGER AS $$
DECLARE
  v_recipient TEXT;
  v_action_label TEXT;
  v_duration_label TEXT;
  v_subject TEXT;
  v_body TEXT;
BEGIN
  SELECT u.email INTO v_recipient
  FROM public.users u
  WHERE LOWER(u.email) = LOWER(NEW.host_email)
  LIMIT 1;

  v_recipient := COALESCE(NULLIF(TRIM(v_recipient), ''), NEW.host_email);

  v_action_label := CASE NEW.action_type
    WHEN 'ban' THEN 'Stream-Bann'
    WHEN 'timeout' THEN 'Stream-Timeout'
    ELSE 'Chat-Mute'
  END;

  IF NEW.action_type = 'ban' THEN
    IF COALESCE(NEW.is_permanent, false) THEN
      v_duration_label := 'Permanent (dauerhaft)';
    ELSE
      v_duration_label := COALESCE(NEW.duration_months, 1)::TEXT || CASE WHEN COALESCE(NEW.duration_months, 1) = 1 THEN ' Monat' ELSE ' Monate' END;
    END IF;
  ELSE
    v_duration_label := COALESCE(NEW.duration_minutes, 10)::TEXT || ' Minuten';
  END IF;

  v_subject := '[PURE LOGIC] Moderationsaktion (' || v_action_label || ') • Fall ' || COALESCE(NEW.case_number, NEW.id);
  v_body :=
    'Hallo,' || E'\n\n' ||
    'in deinem Live-Stream wurde eine Moderations-/Strafaktion durchgeführt:' || E'\n' ||
    '- Aktion: ' || v_action_label || E'\n' ||
    '- Dauer: ' || v_duration_label || E'\n' ||
    '- Fallnummer: ' || COALESCE(NEW.case_number, NEW.id) || E'\n' ||
    '- Betroffener Zuschauer: ' || NEW.target_email || E'\n' ||
    '- Ausgeführt von: ' || NEW.moderator_email || E'\n' ||
    '- Begründung: ' || NEW.reason || E'\n' ||
    '- Zeitpunkt: ' || TO_CHAR(COALESCE(NEW.created_at, NOW()) AT TIME ZONE 'Europe/Vienna', 'DD.MM.YYYY HH24:MI') || ' Uhr' || E'\n\n' ||
    'Viele Grüße' || E'\n' || 'Dein PURE LOGIC Campus-Team';

  INSERT INTO public.streamer_moderation_email_notifications (
    moderation_id, case_number, stream_id, host_email, recipient_email,
    moderator_email, target_email, action_type, duration_label, reason,
    subject, body_text, delivery_status
  )
  VALUES (
    NEW.id, COALESCE(NEW.case_number, NEW.id), NEW.stream_id, LOWER(NEW.host_email), LOWER(v_recipient),
    LOWER(NEW.moderator_email), LOWER(NEW.target_email), NEW.action_type, v_duration_label, NEW.reason,
    v_subject, v_body, 'pending'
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
CREATE POLICY "streamer_mod_mail_select"
  ON public.streamer_moderation_email_notifications
  FOR SELECT
  TO authenticated
  USING (
    LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(recipient_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "streamer_mod_mail_insert" ON public.streamer_moderation_email_notifications;
CREATE POLICY "streamer_mod_mail_insert"
  ON public.streamer_moderation_email_notifications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );

DROP POLICY IF EXISTS "streamer_mod_mail_update" ON public.streamer_moderation_email_notifications;
CREATE POLICY "streamer_mod_mail_update"
  ON public.streamer_moderation_email_notifications
  FOR UPDATE
  TO authenticated
  USING (
    LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  )
  WITH CHECK (
    LOWER(moderator_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(host_email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'office@pure-logic.at'
    OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) LIKE '%admin%'
    OR EXISTS (
      SELECT 1 FROM public.users u
      WHERE LOWER(u.email) = LOWER(COALESCE(auth.jwt() ->> 'email', ''))
        AND u.is_admin = true
    )
  );