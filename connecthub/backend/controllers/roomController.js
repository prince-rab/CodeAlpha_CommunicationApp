const { supabaseAdmin } = require('../config/supabase');
const { isValidUUID, isValidRoomCode } = require('../middleware/validate');

// POST /api/rooms — Create a new meeting room
async function createRoom(req, res) {
  try {
    const { title, description, password, whiteboard_enabled, chat_enabled, screen_share_enabled, scheduled_at } = req.body;

    // Generate unique room code via DB function
    const { data: codeData, error: codeError } = await supabaseAdmin
      .rpc('generate_room_code');
    if (codeError) throw codeError;

    const roomData = {
      room_code: codeData,
      title: title || 'My Meeting',
      description: description || null,
      host_id: req.user.id,
      password: password || null,
      whiteboard_enabled: whiteboard_enabled !== false,
      chat_enabled: chat_enabled !== false,
      screen_share_enabled: screen_share_enabled !== false,
      scheduled_at: scheduled_at || null,
      is_active: true
    };

    const { data: room, error } = await supabaseAdmin
      .from('meeting_rooms')
      .insert(roomData)
      .select()
      .single();

    if (error) throw error;

    // Add host as participant
    await supabaseAdmin.from('room_participants').insert({
      room_id: room.id,
      user_id: req.user.id,
      role: 'host'
    });

    res.status(201).json({ room });
  } catch (err) {
    console.error('[createRoom]', err);
    res.status(500).json({ error: 'Failed to create room' });
  }
}

// GET /api/rooms — List rooms for the authenticated user
async function listRooms(req, res) {
  try {
    const { data: rooms, error } = await supabaseAdmin
      .from('meeting_rooms')
      .select(`
        *,
        profiles:host_id ( username, full_name, avatar_url ),
        room_participants ( count )
      `)
      .eq('host_id', req.user.id)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) throw error;
    res.json({ rooms });
  } catch (err) {
    console.error('[listRooms]', err);
    res.status(500).json({ error: 'Failed to list rooms' });
  }
}

// GET /api/rooms/:roomCode — Get room details by code
async function getRoom(req, res) {
  try {
    const { roomCode } = req.params;
    if (!isValidRoomCode(roomCode)) {
      return res.status(400).json({ error: 'Invalid room code format' });
    }

    const { data: room, error } = await supabaseAdmin
      .from('meeting_rooms')
      .select(`
        *,
        profiles:host_id ( id, username, full_name, avatar_url )
      `)
      .eq('room_code', roomCode.toUpperCase())
      .single();

    if (error || !room) {
      return res.status(404).json({ error: 'Room not found' });
    }

    if (!room.is_active) {
      if (!room.ended_at) {
        // Automatically activate scheduled room when any participant joins
        const { error: activeError } = await supabaseAdmin
          .from('meeting_rooms')
          .update({ is_active: true })
          .eq('id', room.id);
        if (activeError) throw activeError;
        room.is_active = true;
      } else {
        return res.status(410).json({ error: 'This meeting has ended' });
      }
    }

    // Verify password if set
    const providedPassword = req.query.password || req.body?.password;
    if (room.password && providedPassword !== room.password) {
      if (providedPassword === undefined) {
        return res.status(403).json({ error: 'This room requires a password', requires_password: true });
      }
      return res.status(403).json({ error: 'Incorrect room password' });
    }

    // Get active participants
    const { data: participants } = await supabaseAdmin
      .from('room_participants')
      .select(`
        *,
        profiles ( id, username, full_name, avatar_url )
      `)
      .eq('room_id', room.id)
      .is('left_at', null);

    res.json({ room, participants: participants || [] });
  } catch (err) {
    console.error('[getRoom]', err);
    res.status(500).json({ error: 'Failed to fetch room' });
  }
}

// PATCH /api/rooms/:roomId/end — End the meeting
async function endRoom(req, res) {
  try {
    const { roomId } = req.params;
    if (!isValidUUID(roomId)) {
      return res.status(400).json({ error: 'Invalid room ID' });
    }

    // Verify host
    const { data: room } = await supabaseAdmin
      .from('meeting_rooms')
      .select('host_id')
      .eq('id', roomId)
      .single();

    if (!room || room.host_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the host can end this meeting' });
    }

    const { error } = await supabaseAdmin
      .from('meeting_rooms')
      .update({ is_active: false, ended_at: new Date().toISOString() })
      .eq('id', roomId);

    if (error) throw error;

    // Mark all participants as left
    await supabaseAdmin
      .from('room_participants')
      .update({ left_at: new Date().toISOString() })
      .eq('room_id', roomId)
      .is('left_at', null);

    res.json({ message: 'Meeting ended' });
  } catch (err) {
    console.error('[endRoom]', err);
    res.status(500).json({ error: 'Failed to end room' });
  }
}

// GET /api/rooms/:roomId/messages — Get chat history
async function getRoomMessages(req, res) {
  try {
    const { roomId } = req.params;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const offset = parseInt(req.query.offset) || 0;

    if (!isValidUUID(roomId)) {
      return res.status(400).json({ error: 'Invalid room ID' });
    }

    const { data: messages, error, count } = await supabaseAdmin
      .from('messages')
      .select(`
        *,
        profiles:sender_id ( id, username, full_name, avatar_url )
      `, { count: 'exact' })
      .eq('room_id', roomId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;

    res.json({ messages: messages.reverse(), total: count });
  } catch (err) {
    console.error('[getRoomMessages]', err);
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
}

// GET /api/rooms/:roomId/files — Get shared files
async function getRoomFiles(req, res) {
  try {
    const { roomId } = req.params;
    if (!isValidUUID(roomId)) {
      return res.status(400).json({ error: 'Invalid room ID' });
    }

    const { data: files, error } = await supabaseAdmin
      .from('shared_files')
      .select(`
        *,
        profiles:uploader_id ( id, username, full_name, avatar_url )
      `)
      .eq('room_id', roomId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json({ files });
  } catch (err) {
    console.error('[getRoomFiles]', err);
    res.status(500).json({ error: 'Failed to fetch files' });
  }
}
// DELETE /api/rooms/:roomId — Delete a meeting room completely
async function deleteRoom(req, res) {
  try {
    const { roomId } = req.params;
    if (!isValidUUID(roomId)) {
      return res.status(400).json({ error: 'Invalid room ID' });
    }

    // Verify ownership
    const { data: room, error: fetchErr } = await supabaseAdmin
      .from('meeting_rooms')
      .select('host_id')
      .eq('id', roomId)
      .single();

    if (fetchErr || !room) {
      return res.status(404).json({ error: 'Room not found' });
    }

    if (room.host_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the host can delete this meeting room' });
    }

    // Delete room from meeting_rooms (ON DELETE CASCADE deletes other dependencies)
    const { error: deleteErr } = await supabaseAdmin
      .from('meeting_rooms')
      .delete()
      .eq('id', roomId);

    if (deleteErr) throw deleteErr;

    res.json({ message: 'Meeting room deleted successfully' });
  } catch (err) {
    console.error('[deleteRoom]', err);
    res.status(500).json({ error: 'Failed to delete meeting room' });
  }
}

module.exports = { createRoom, listRooms, getRoom, endRoom, deleteRoom, getRoomMessages, getRoomFiles };
