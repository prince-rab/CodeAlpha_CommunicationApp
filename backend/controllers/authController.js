const { supabaseAdmin } = require('../config/supabase');

// POST /api/auth/signup
async function signup(req, res) {
  try {
    const { email, password, username, full_name } = req.body;
    if (!email || !password || !username) {
      return res.status(400).json({ error: 'email, password and username are required' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: email.toLowerCase().trim(),
      password,
      email_confirm: true,        // auto-confirm so user can log in immediately
      user_metadata: { username, full_name: full_name || username }
    });

    if (error) {
      if (error.message.includes('already registered') || error.message.includes('already exists')) {
        return res.status(409).json({ error: 'Email already in use' });
      }
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json({
      message: 'Account created. You can now sign in.',
      user_id: data.user.id
    });
  } catch (err) {
    console.error('[signup]', err);
    return res.status(500).json({ error: 'Server error during signup' });
  }
}

// POST /api/auth/login
async function login(req, res) {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    // Use anon client to sign in (respects Supabase auth flow)
    const { createClient } = require('@supabase/supabase-js');
    const anonClient = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_ANON_KEY
    );

    const { data, error } = await anonClient.auth.signInWithPassword({
      email: email.toLowerCase().trim(),
      password
    });

    if (error || !data.session) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Fetch the profile using the service role client so we always get data
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('id, username, full_name, avatar_url, bio, is_online, last_seen')
      .eq('id', data.user.id)
      .single();

    // Upsert online status
    await supabaseAdmin
      .from('profiles')
      .update({ is_online: true, last_seen: new Date().toISOString() })
      .eq('id', data.user.id);

    return res.json({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at,
      user: {
        id: data.user.id,
        email: data.user.email,
        user_metadata: data.user.user_metadata
      },
      profile: profile || null
    });
  } catch (err) {
    console.error('[login]', err);
    return res.status(500).json({ error: 'Server error during login' });
  }
}

// POST /api/auth/logout
async function logout(req, res) {
  try {
    if (req.user?.id) {
      await supabaseAdmin
        .from('profiles')
        .update({ is_online: false, last_seen: new Date().toISOString() })
        .eq('id', req.user.id);
    }
    res.json({ message: 'Logged out successfully' });
  } catch (err) {
    console.error('[logout]', err);
    res.status(500).json({ error: 'Server error during logout' });
  }
}

// POST /api/auth/forgot-password
async function forgotPassword(req, res) {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });

    const { createClient } = require('@supabase/supabase-js');
    const anonClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

    await anonClient.auth.resetPasswordForEmail(email.toLowerCase().trim(), {
      redirectTo: `${process.env.FRONTEND_URL || 'http://localhost:3000'}/pages/forgot-password.html`
    });

    // Always return success (prevent email enumeration)
    return res.json({ message: 'If that email exists, a reset link has been sent.' });
  } catch (err) {
    console.error('[forgotPassword]', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

// GET /api/auth/me  — returns user + profile together
async function getMe(req, res) {
  try {
    // req.user is set by authenticateToken middleware
    const userId = req.user.id;

    const { data: profile, error } = await supabaseAdmin
      .from('profiles')
      .select('id, username, full_name, avatar_url, bio, is_online, last_seen, created_at')
      .eq('id', userId)
      .single();

    if (error) {
      // Profile row may not exist yet — return user without profile
      console.warn('[getMe] Profile not found for', userId, error.message);
      return res.json({ user: req.user, profile: null });
    }

    return res.json({ user: req.user, profile });
  } catch (err) {
    console.error('[getMe]', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

module.exports = { signup, login, logout, forgotPassword, getMe };
