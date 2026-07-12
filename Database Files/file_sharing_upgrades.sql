-- ============================================================
-- ConnectHub — File Sharing Upgrades (Run AFTER database.sql)
-- Paste into Supabase SQL Editor → Run
-- ============================================================

-- Create file_accesses table to log saved/accessed files
CREATE TABLE IF NOT EXISTS public.file_accesses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  file_id UUID NOT NULL REFERENCES public.shared_files(id) ON DELETE CASCADE,
  accessor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  room_id UUID REFERENCES public.meeting_rooms(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexing for fast retrieval of user accesses and file stats
CREATE INDEX IF NOT EXISTS idx_file_accesses_accessor_id ON public.file_accesses(accessor_id);
CREATE INDEX IF NOT EXISTS idx_file_accesses_file_id ON public.file_accesses(file_id);

-- Enable Row Level Security (RLS)
ALTER TABLE public.file_accesses ENABLE ROW LEVEL SECURITY;

-- RLS Policies
DROP POLICY IF EXISTS "Users can view their own file accesses" ON public.file_accesses;
CREATE POLICY "Users can view their own file accesses"
  ON public.file_accesses FOR SELECT USING (auth.uid() = accessor_id);

DROP POLICY IF EXISTS "Users can insert their own file accesses" ON public.file_accesses;
CREATE POLICY "Users can insert their own file accesses"
  ON public.file_accesses FOR INSERT WITH CHECK (auth.uid() = accessor_id);

-- Enable Realtime for file_accesses table (optional but good practice)
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.file_accesses;
  EXCEPTION
    WHEN duplicate_object THEN
      NULL; -- already added, ignore
  END;
END $$;
