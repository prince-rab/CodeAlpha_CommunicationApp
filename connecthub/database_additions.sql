-- ============================================================
-- ConnectHub — Database Additions (Run AFTER database.sql)
-- Paste into Supabase SQL Editor → Run
-- ============================================================

-- ── 1. SCHEDULED MEETINGS TABLE ────────────────────────────────
CREATE TABLE IF NOT EXISTS public.scheduled_meetings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  room_id UUID REFERENCES public.meeting_rooms(id) ON DELETE CASCADE,
  host_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER DEFAULT 60,
  timezone TEXT DEFAULT 'UTC',
  invite_emails TEXT[],         -- Array of invited email addresses
  password TEXT,
  is_recurring BOOLEAN DEFAULT FALSE,
  recurrence_rule TEXT,         -- RRULE string e.g. FREQ=WEEKLY;BYDAY=MO
  status TEXT DEFAULT 'upcoming' CHECK (status IN ('upcoming','live','completed','cancelled')),
  meeting_link TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_meetings_host_id ON public.scheduled_meetings(host_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_meetings_scheduled_at ON public.scheduled_meetings(scheduled_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_meetings_status ON public.scheduled_meetings(status);

-- Auto update updated_at
DROP TRIGGER IF EXISTS scheduled_meetings_updated_at ON public.scheduled_meetings;
CREATE TRIGGER scheduled_meetings_updated_at
  BEFORE UPDATE ON public.scheduled_meetings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- RLS
ALTER TABLE public.scheduled_meetings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Scheduled meetings viewable by authenticated users" ON public.scheduled_meetings;
CREATE POLICY "Scheduled meetings viewable by authenticated users"
  ON public.scheduled_meetings FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Users can create scheduled meetings" ON public.scheduled_meetings;
CREATE POLICY "Users can create scheduled meetings"
  ON public.scheduled_meetings FOR INSERT WITH CHECK (auth.uid() = host_id);

DROP POLICY IF EXISTS "Hosts can update their scheduled meetings" ON public.scheduled_meetings;
CREATE POLICY "Hosts can update their scheduled meetings"
  ON public.scheduled_meetings FOR UPDATE USING (auth.uid() = host_id);

DROP POLICY IF EXISTS "Hosts can delete their scheduled meetings" ON public.scheduled_meetings;
CREATE POLICY "Hosts can delete their scheduled meetings"
  ON public.scheduled_meetings FOR DELETE USING (auth.uid() = host_id);

-- Realtime
ALTER PUBLICATION supabase_realtime ADD TABLE public.scheduled_meetings;

-- ── 2. MEETING REACTIONS TABLE (persisted for analytics) ───────
CREATE TABLE IF NOT EXISTS public.meeting_reactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  room_id UUID NOT NULL REFERENCES public.meeting_rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_meeting_reactions_room_id ON public.meeting_reactions(room_id);

ALTER TABLE public.meeting_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Reactions viewable by authenticated users" ON public.meeting_reactions;
CREATE POLICY "Reactions viewable by authenticated users"
  ON public.meeting_reactions FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Users can insert own reactions" ON public.meeting_reactions;
CREATE POLICY "Users can insert own reactions"
  ON public.meeting_reactions FOR INSERT WITH CHECK (auth.uid() = user_id);

-- ── 3. ADD password_hash TO meeting_rooms (if not exists) ──────
ALTER TABLE public.meeting_rooms
  ADD COLUMN IF NOT EXISTS require_password BOOLEAN DEFAULT FALSE;

-- ── 4. ADD FUNCTION: auto-create room when scheduling ──────────
CREATE OR REPLACE FUNCTION public.create_room_for_schedule()
RETURNS TRIGGER AS $$
DECLARE
  new_room_id UUID;
  new_room_code TEXT;
BEGIN
  -- Only create a room if one isn't linked yet
  IF NEW.room_id IS NULL THEN
    SELECT public.generate_room_code() INTO new_room_code;

    INSERT INTO public.meeting_rooms (
      room_code, title, description, host_id, password,
      is_active, scheduled_at
    ) VALUES (
      new_room_code, NEW.title, NEW.description, NEW.host_id,
      NEW.password, FALSE, NEW.scheduled_at
    ) RETURNING id INTO new_room_id;

    -- Update the meeting link
    NEW.room_id := new_room_id;
    NEW.meeting_link := new_room_code;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS auto_create_room_for_schedule ON public.scheduled_meetings;
CREATE TRIGGER auto_create_room_for_schedule
  BEFORE INSERT ON public.scheduled_meetings
  FOR EACH ROW EXECUTE FUNCTION public.create_room_for_schedule();

-- ── 5. VIEW: upcoming meetings per user ────────────────────────
CREATE OR REPLACE VIEW public.my_upcoming_meetings AS
SELECT
  sm.*,
  mr.room_code,
  mr.is_active AS room_active,
  p.full_name AS host_name,
  p.avatar_url AS host_avatar
FROM public.scheduled_meetings sm
JOIN public.profiles p ON p.id = sm.host_id
LEFT JOIN public.meeting_rooms mr ON mr.id = sm.room_id
WHERE sm.scheduled_at >= NOW() - INTERVAL '1 hour'
  AND sm.status != 'cancelled'
ORDER BY sm.scheduled_at ASC;

-- ── 6. NOTIFICATION HELPER: notify invitees ────────────────────
CREATE OR REPLACE FUNCTION public.notify_meeting_invitees()
RETURNS TRIGGER AS $$
BEGIN
  -- Insert notification for each invited user found in profiles
  INSERT INTO public.notifications (user_id, type, title, body, data)
  SELECT
    p.id,
    'meeting_invite',
    'Meeting Invitation: ' || NEW.title,
    'You are invited to a meeting on ' || to_char(NEW.scheduled_at AT TIME ZONE NEW.timezone, 'Mon DD, YYYY at HH12:MI AM TZ'),
    jsonb_build_object('scheduled_meeting_id', NEW.id, 'room_id', NEW.room_id)
  FROM public.profiles p
  WHERE p.id != NEW.host_id;  -- Don't notify the host themselves

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Uncomment to enable auto-notification on schedule create:
-- CREATE TRIGGER on_schedule_created
--   AFTER INSERT ON public.scheduled_meetings
--   FOR EACH ROW EXECUTE FUNCTION public.notify_meeting_invitees();

-- ── 7. INDEX improvements for profile lookup ───────────────────
CREATE INDEX IF NOT EXISTS idx_profiles_id ON public.profiles(id);

-- ── 8. ENSURE profiles row always exists for auth users ────────
-- Re-create the trigger to be more robust
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, username, full_name, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(
      NEW.raw_user_meta_data->>'username',
      LOWER(REPLACE(COALESCE(NEW.raw_user_meta_data->>'full_name', ''), ' ', '_')),
      SPLIT_PART(NEW.email, '@', 1)
    ),
    COALESCE(NEW.raw_user_meta_data->>'full_name', SPLIT_PART(NEW.email, '@', 1)),
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO UPDATE SET
    username = EXCLUDED.username,
    full_name = EXCLUDED.full_name,
    avatar_url = COALESCE(EXCLUDED.avatar_url, profiles.avatar_url),
    updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DO $$
BEGIN
  RAISE NOTICE 'ConnectHub database additions applied successfully!';
  RAISE NOTICE 'New tables: scheduled_meetings, meeting_reactions';
  RAISE NOTICE 'New columns: meeting_rooms.require_password';
  RAISE NOTICE 'New views: my_upcoming_meetings';
END $$;
