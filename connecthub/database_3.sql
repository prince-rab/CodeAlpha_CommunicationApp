-- 1. Create Scheduled Meetings Table
CREATE TABLE IF NOT EXISTS public.scheduled_meetings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  room_id UUID REFERENCES public.meeting_rooms(id) ON DELETE CASCADE,
  host_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER DEFAULT 60,
  timezone TEXT DEFAULT 'UTC',
  invite_emails TEXT[],
  password TEXT,
  is_recurring BOOLEAN DEFAULT FALSE,
  recurrence_rule TEXT,
  status TEXT DEFAULT 'upcoming' CHECK (status IN ('upcoming','live','completed','cancelled')),
  meeting_link TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Add Indexes
CREATE INDEX IF NOT EXISTS idx_scheduled_meetings_host_id ON public.scheduled_meetings(host_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_meetings_scheduled_at ON public.scheduled_meetings(scheduled_at);

-- 3. Enable RLS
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

-- 4. Enable Realtime (Idempotent wrap)
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.scheduled_meetings;
  EXCEPTION
    WHEN duplicate_object THEN
      NULL; -- already added, ignore
  END;
END $$;

-- 5. Trigger helper: auto-create room when scheduling
CREATE OR REPLACE FUNCTION public.create_room_for_schedule()
RETURNS TRIGGER AS $$
DECLARE
  new_room_id UUID;
  new_room_code TEXT;
BEGIN
  IF NEW.room_id IS NULL THEN
    SELECT public.generate_room_code() INTO new_room_code;

    INSERT INTO public.meeting_rooms (
      room_code, title, description, host_id, password,
      is_active, scheduled_at
    ) VALUES (
      new_room_code, NEW.title, NEW.description, NEW.host_id,
      NEW.password, FALSE, NEW.scheduled_at
    ) RETURNING id INTO new_room_id;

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

-- 6. Add password checkbox helper to meeting_rooms if not already present
ALTER TABLE public.meeting_rooms
  ADD COLUMN IF NOT EXISTS require_password BOOLEAN DEFAULT FALSE;
