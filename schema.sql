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