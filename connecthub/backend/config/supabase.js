const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase env variables: SUPABASE_URL and SUPABASE_ANON_KEY are required');
}

// Anon client — used for public/user-scoped operations
const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Service-role (admin) client — bypasses RLS, used in server-side controllers
// Falls back to anon client if service key is not set (dev convenience only)
const supabaseAdmin = supabaseServiceKey
  ? createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
  : supabase;

if (!supabaseServiceKey) {
  console.warn('[Supabase] SUPABASE_SERVICE_ROLE_KEY not set — using anon client as admin. Set it for full server-side access.');
}

module.exports = { supabase, supabaseAdmin };