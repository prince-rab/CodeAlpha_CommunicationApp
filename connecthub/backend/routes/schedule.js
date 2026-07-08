const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticateToken } = require('../middleware/auth');

// POST /api/schedule — create scheduled meeting
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { title, description, scheduled_at, duration_minutes, password } = req.body;
    if (!title || !scheduled_at) {
      return res.status(400).json({ error: 'title and scheduled_at are required' });
    }

    const { data, error } = await supabaseAdmin
      .from('scheduled_meetings')
      .insert({
        host_id: req.user.id,
        title: title.trim(),
        description: description || null,
        scheduled_at: new Date(scheduled_at).toISOString(),
        duration_minutes: duration_minutes || 60,
        password: password || null,
        status: 'upcoming'
      })
      .select()
      .single();

    if (error) throw error;
    return res.status(201).json({ meeting: data });
  } catch (err) {
    console.error('[schedule POST]', err);
    return res.status(500).json({ error: err.message });
  }
});

// GET /api/schedule — list user's scheduled meetings
router.get('/', authenticateToken, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('scheduled_meetings')
      .select(`
        *,
        meeting_rooms ( room_code, is_active )
      `)
      .eq('host_id', req.user.id)
      .order('scheduled_at', { ascending: true });

    if (error) throw error;

    // Flatten room_code from joined table
    const meetings = (data || []).map(m => ({
      ...m,
      room_code: m.meeting_rooms?.room_code || m.meeting_link || null,
      room_active: m.meeting_rooms?.is_active || false
    }));

    return res.json({ meetings });
  } catch (err) {
    console.error('[schedule GET]', err);
    return res.status(500).json({ error: err.message });
  }
});

// PATCH /api/schedule/:id — update scheduled meeting
router.patch('/:id', authenticateToken, async (req, res) => {
  try {
    const { title, description, scheduled_at, duration_minutes, status } = req.body;
    const updates = {};
    if (title) updates.title = title.trim();
    if (description !== undefined) updates.description = description;
    if (scheduled_at) updates.scheduled_at = new Date(scheduled_at).toISOString();
    if (duration_minutes) updates.duration_minutes = duration_minutes;
    if (status) updates.status = status;

    const { data, error } = await supabaseAdmin
      .from('scheduled_meetings')
      .update(updates)
      .eq('id', req.params.id)
      .eq('host_id', req.user.id) // ensure ownership
      .select()
      .single();

    if (error) throw error;
    return res.json({ meeting: data });
  } catch (err) {
    console.error('[schedule PATCH]', err);
    return res.status(500).json({ error: err.message });
  }
});

// DELETE /api/schedule/:id
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    // 1. Get room_id
    const { data, error: getErr } = await supabaseAdmin
      .from('scheduled_meetings')
      .select('room_id')
      .eq('id', req.params.id)
      .eq('host_id', req.user.id)
      .single();
    
    if (getErr || !data) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    // 2. Delete room (which deletes the scheduled meeting automatically due to ON DELETE CASCADE)
    if (data.room_id) {
      const { error: delErr } = await supabaseAdmin
        .from('meeting_rooms')
        .delete()
        .eq('id', data.room_id)
        .eq('host_id', req.user.id);
      if (delErr) throw delErr;
    } else {
      // Fallback: delete scheduled meeting directly
      const { error: delErr } = await supabaseAdmin
        .from('scheduled_meetings')
        .delete()
        .eq('id', req.params.id)
        .eq('host_id', req.user.id);
      if (delErr) throw delErr;
    }

    return res.json({ message: 'Meeting deleted successfully' });
  } catch (err) {
    console.error('[schedule DELETE]', err);
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
