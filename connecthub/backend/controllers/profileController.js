const { supabaseAdmin } = require('../config/supabase');
const { sanitizeString } = require('../middleware/validate');

// GET /api/profiles/me  ← must be registered BEFORE /:userId
async function getMyProfile(req, res) {
  try {
    const userId = req.user.id;
    const { data: profile, error } = await supabaseAdmin
      .from('profiles')
      .select('id, username, full_name, avatar_url, bio, is_online, last_seen, created_at')
      .eq('id', userId)
      .single();

    if (error || !profile) {
      // Profile row doesn't exist yet — create a minimal one
      const email = req.user.email || '';
      const username = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_');
      const { data: newProfile } = await supabaseAdmin
        .from('profiles')
        .upsert({
          id: userId,
          username,
          full_name: req.user.user_metadata?.full_name || username,
          avatar_url: req.user.user_metadata?.avatar_url || null
        })
        .select()
        .single();
      return res.json({ profile: newProfile || { id: userId, username, full_name: username } });
    }

    return res.json({ profile });
  } catch (err) {
    console.error('[getMyProfile]', err);
    return res.status(500).json({ error: 'Server error fetching profile' });
  }
}

// GET /api/profiles/:userId
async function getProfile(req, res) {
  try {
    const { userId } = req.params;
    const { data: profile, error } = await supabaseAdmin
      .from('profiles')
      .select('id, username, full_name, avatar_url, bio, is_online, last_seen, created_at')
      .eq('id', userId)
      .single();

    if (error || !profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }
    return res.json({ profile });
  } catch (err) {
    console.error('[getProfile]', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

// PATCH /api/profiles/me
async function updateProfile(req, res) {
  try {
    const { full_name, bio, username } = req.body;
    const updates = {};

    if (full_name !== undefined) updates.full_name = sanitizeString(full_name);
    if (bio !== undefined) updates.bio = sanitizeString(bio);
    if (username !== undefined) {
      if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) {
        return res.status(400).json({ error: 'Username must be 3-30 alphanumeric characters or underscores' });
      }
      updates.username = username.toLowerCase();
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    const { data: profile, error } = await supabaseAdmin
      .from('profiles')
      .update(updates)
      .eq('id', req.user.id)
      .select()
      .single();

    if (error) {
      if (error.message.includes('duplicate') || error.message.includes('unique')) {
        return res.status(409).json({ error: 'Username already taken' });
      }
      throw error;
    }

    return res.json({ profile });
  } catch (err) {
    console.error('[updateProfile]', err);
    return res.status(500).json({ error: 'Failed to update profile' });
  }
}

// POST /api/profiles/avatar
async function uploadAvatar(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const fileExt = req.file.mimetype.split('/')[1] || 'jpg';
    const filePath = `${req.user.id}/avatar.${fileExt}`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from('avatars')
      .upload(filePath, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: true
      });

    if (uploadError) throw uploadError;

    const { data: { publicUrl } } = supabaseAdmin.storage
      .from('avatars')
      .getPublicUrl(filePath);

    await supabaseAdmin
      .from('profiles')
      .update({ avatar_url: publicUrl })
      .eq('id', req.user.id);

    return res.json({ avatar_url: publicUrl });
  } catch (err) {
    console.error('[uploadAvatar]', err);
    return res.status(500).json({ error: 'Failed to upload avatar' });
  }
}

module.exports = { getMyProfile, getProfile, updateProfile, uploadAvatar };
