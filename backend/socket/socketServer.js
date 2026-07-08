const { supabaseAdmin } = require('../config/supabase');
const { logger } = require('../utils/logger');

/**
 * ConnectHub Socket.io Server
 * Handles: WebRTC signaling, chat, whiteboard, file sharing, presence
 */

// In-memory room state (peer connections, participants)
const rooms = new Map(); // roomId -> { participants: Map<socketId, userInfo> }

function getRoomState(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, { participants: new Map() });
  }
  return rooms.get(roomId);
}

function initSocketServer(io) {
  // Authentication middleware for Socket.io
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.split(' ')[1];
      if (!token) return next(new Error('Authentication required'));

      const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
      if (error || !user) return next(new Error('Invalid token'));

      // Fetch profile
      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('id, username, full_name, avatar_url')
        .eq('id', user.id)
        .single();

      socket.userId = user.id;
      socket.userProfile = profile || { id: user.id, username: user.email, full_name: user.email };
      next();
    } catch (err) {
      logger.error('Socket auth error', { message: err.message });
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket) => {
    logger.socket('connect', { socketId: socket.id, userId: socket.userId });

    // ── JOIN ROOM ──────────────────────────────────────────────
    socket.on('join-room', async ({ roomId, roomCode }) => {
      try {
        if (!roomId && !roomCode) return;

        let targetRoomId = roomId;

        if (!targetRoomId && roomCode) {
          const { data: room } = await supabaseAdmin
            .from('meeting_rooms')
            .select('id')
            .eq('room_code', roomCode.toUpperCase())
            .single();
          if (!room) {
            socket.emit('error', { message: 'Room not found' });
            return;
          }
          targetRoomId = room.id;
        }

        const roomState = getRoomState(targetRoomId);
        const userInfo = {
          socketId: socket.id,
          userId: socket.userId,
          profile: socket.userProfile,
          isMuted: false,
          isVideoOff: false,
          isScreenSharing: false
        };

        // Store in room state
        roomState.participants.set(socket.id, userInfo);
        socket.roomId = targetRoomId;
        socket.join(targetRoomId);

        // Notify existing participants about new user
        socket.to(targetRoomId).emit('user-connected', {
          socketId: socket.id,
          userId: socket.userId,
          profile: socket.userProfile
        });

        // Send existing participants to the new joiner
        const existingParticipants = Array.from(roomState.participants.entries())
          .filter(([sid]) => sid !== socket.id)
          .map(([, info]) => info);

        socket.emit('room-participants', { participants: existingParticipants });

        // Update DB participant record
        await supabaseAdmin
          .from('room_participants')
          .upsert({
            room_id: targetRoomId,
            user_id: socket.userId,
            role: 'participant',
            joined_at: new Date().toISOString(),
            left_at: null
          }, { onConflict: 'room_id,user_id' });

        // Update online status
        await supabaseAdmin
          .from('profiles')
          .update({ is_online: true })
          .eq('id', socket.userId);

        logger.socket('join-room', { userId: socket.userId, roomId: targetRoomId });
      } catch (err) {
        logger.error('join-room error', { message: err.message });
        socket.emit('error', { message: 'Failed to join room' });
      }
    });

    // ── WebRTC SIGNALING ───────────────────────────────────────

    // Relay WebRTC offer
    socket.on('offer', ({ targetSocketId, offer }) => {
      logger.socket('offer', { from: socket.id, to: targetSocketId });
      io.to(targetSocketId).emit('offer', {
        offer,
        fromSocketId: socket.id,
        fromUserId: socket.userId,
        fromProfile: socket.userProfile
      });
    });

    // Relay WebRTC answer
    socket.on('answer', ({ targetSocketId, answer }) => {
      logger.socket('answer', { from: socket.id, to: targetSocketId });
      io.to(targetSocketId).emit('answer', {
        answer,
        fromSocketId: socket.id
      });
    });

    // Relay ICE candidates
    socket.on('ice-candidate', ({ targetSocketId, candidate }) => {
      io.to(targetSocketId).emit('ice-candidate', {
        candidate,
        fromSocketId: socket.id
      });
    });

    // ── MEDIA STATE ────────────────────────────────────────────

    socket.on('media-state-change', ({ isMuted, isVideoOff }) => {
      const roomState = socket.roomId ? getRoomState(socket.roomId) : null;
      if (roomState && roomState.participants.has(socket.id)) {
        const participant = roomState.participants.get(socket.id);
        if (isMuted !== undefined) participant.isMuted = isMuted;
        if (isVideoOff !== undefined) participant.isVideoOff = isVideoOff;
      }
      socket.to(socket.roomId).emit('user-media-state', {
        socketId: socket.id,
        isMuted,
        isVideoOff
      });
    });

    // ── SCREEN SHARING ─────────────────────────────────────────

    socket.on('screen-share-started', () => {
      const roomState = socket.roomId ? getRoomState(socket.roomId) : null;
      if (roomState && roomState.participants.has(socket.id)) {
        roomState.participants.get(socket.id).isScreenSharing = true;
      }
      socket.to(socket.roomId).emit('screen-share-started', {
        socketId: socket.id,
        userId: socket.userId,
        profile: socket.userProfile
      });
      logger.socket('screen-share-started', { userId: socket.userId });
    });

    socket.on('screen-share-stopped', () => {
      const roomState = socket.roomId ? getRoomState(socket.roomId) : null;
      if (roomState && roomState.participants.has(socket.id)) {
        roomState.participants.get(socket.id).isScreenSharing = false;
      }
      socket.to(socket.roomId).emit('screen-share-stopped', {
        socketId: socket.id,
        userId: socket.userId
      });
    });

    // ── CHAT ───────────────────────────────────────────────────

    socket.on('chat-message', async ({ roomId, content, messageType = 'text', fileData }) => {
      try {
        if (!content && !fileData) return;
        const targetRoomId = roomId || socket.roomId;
        if (!targetRoomId) return;

        const sanitizedContent = content ? content.substring(0, 2000) : '';

        // Persist to DB
        const { data: message, error } = await supabaseAdmin
          .from('messages')
          .insert({
            room_id: targetRoomId,
            sender_id: socket.userId,
            content: sanitizedContent,
            message_type: messageType,
            file_url: fileData?.url || null,
            file_name: fileData?.name || null,
            file_size: fileData?.size || null
          })
          .select(`
            *,
            profiles:sender_id ( id, username, full_name, avatar_url )
          `)
          .single();

        if (error) throw error;

        // Broadcast to room
        io.to(targetRoomId).emit('chat-message', { message });
        logger.socket('chat-message', { userId: socket.userId, roomId: targetRoomId });
      } catch (err) {
        logger.error('chat-message error', { message: err.message });
        socket.emit('error', { message: 'Failed to send message' });
      }
    });

    // Typing indicator
    socket.on('typing-start', () => {
      socket.to(socket.roomId).emit('user-typing', {
        socketId: socket.id,
        userId: socket.userId,
        profile: socket.userProfile
      });
    });

    socket.on('typing-stop', () => {
      socket.to(socket.roomId).emit('user-stopped-typing', {
        socketId: socket.id,
        userId: socket.userId
      });
    });

    // ── WHITEBOARD ─────────────────────────────────────────────
    socket.on('whiteboard-toggle', ({ roomId, active, presenter, username }) => {
      const targetRoomId = roomId || socket.roomId;
      if (!targetRoomId) return;

      socket.to(targetRoomId).emit('whiteboard-toggle-event', {
        active,
        presenter,
        username,
        socketId: socket.id
      });
      logger.socket('whiteboard-toggle', { userId: socket.userId, roomId: targetRoomId, active });
    });

    socket.on('whiteboard-draw', async ({ roomId, eventData }) => {
      try {
        const targetRoomId = roomId || socket.roomId;
        if (!targetRoomId) return;

        // Broadcast to all others in room
        socket.to(targetRoomId).emit('whiteboard-draw', {
          socketId: socket.id,
          userId: socket.userId,
          eventData
        });

        // Persist to DB for replay when new users join
        await supabaseAdmin.from('whiteboard_events').insert({
          room_id: targetRoomId,
          user_id: socket.userId,
          event_type: eventData.type || 'draw',
          event_data: eventData
        });
      } catch (err) {
        logger.error('whiteboard-draw error', { message: err.message });
      }
    });

    socket.on('whiteboard-clear', async ({ roomId }) => {
      const targetRoomId = roomId || socket.roomId;
      if (!targetRoomId) return;

      socket.to(targetRoomId).emit('whiteboard-clear', { userId: socket.userId });

      await supabaseAdmin.from('whiteboard_events').insert({
        room_id: targetRoomId,
        user_id: socket.userId,
        event_type: 'clear',
        event_data: { type: 'clear', timestamp: Date.now() }
      });
    });

    // Request full whiteboard history when joining
    socket.on('whiteboard-sync-request', async ({ roomId }) => {
      try {
        const targetRoomId = roomId || socket.roomId;
        if (!targetRoomId) return;

        const { data: events } = await supabaseAdmin
          .from('whiteboard_events')
          .select('*')
          .eq('room_id', targetRoomId)
          .order('created_at', { ascending: true })
          .limit(1000);

        socket.emit('whiteboard-sync', { events: events || [] });
      } catch (err) {
        logger.error('whiteboard-sync error', { message: err.message });
      }
    });

    // ── FILE SHARING ───────────────────────────────────────────

    socket.on('file-shared', ({ roomId, fileData }) => {
      const targetRoomId = roomId || socket.roomId;
      if (!targetRoomId) return;

      socket.to(targetRoomId).emit('file-shared', {
        socketId: socket.id,
        userId: socket.userId,
        profile: socket.userProfile,
        fileData
      });
    });

    // ── REACTIONS ──────────────────────────────────────────────
    // Use io.to (not socket.to) so ALL participants including sender see the reaction

    socket.on('reaction', async ({ emoji }) => {
      if (!socket.roomId) return;
      const validEmojis = ['👍','❤️','😂','😮','👏','🎉','🔥','💯'];
      if (!validEmojis.includes(emoji)) return;

      // Broadcast to ALL in room (including sender)
      io.to(socket.roomId).emit('reaction', {
        socketId: socket.id,
        userId: socket.userId,
        profile: socket.userProfile,
        emoji
      });

      // Persist reaction (fire-and-forget)
      supabaseAdmin.from('meeting_reactions').insert({
        room_id: socket.roomId,
        user_id: socket.userId,
        emoji
      }).catch(() => {});
    });

    // ── HAND RAISE ─────────────────────────────────────────────
    // Broadcast to ALL in room so sender sees their own raised-hand state on tiles

    socket.on('raise-hand', ({ raised }) => {
      if (!socket.roomId) return;
      // Broadcast to everyone in room (io.to includes sender)
      io.to(socket.roomId).emit('hand-raised', {
        socketId: socket.id,
        userId: socket.userId,
        profile: socket.userProfile,
        raised: Boolean(raised)
      });
    });

    // ── ACTIVE SPEAKER ─────────────────────────────────────────

    socket.on('speaking', ({ isSpeaking }) => {
      if (!socket.roomId) return;
      socket.to(socket.roomId).emit('user-speaking', {
        socketId: socket.id,
        isSpeaking
      });
    });

    // ── DISCONNECT ─────────────────────────────────────────────

    socket.on('leave-room', () => {
      handleDisconnect(socket, io);
    });

    socket.on('disconnect', () => {
      handleDisconnect(socket, io);
    });
  });
}

async function handleDisconnect(socket, io) {
  const roomId = socket.roomId;
  if (!roomId) return;

  logger.socket('disconnect', { socketId: socket.id, userId: socket.userId, roomId });

  const roomState = getRoomState(roomId);
  roomState.participants.delete(socket.id);

  // Notify others in room
  socket.to(roomId).emit('user-disconnected', {
    socketId: socket.id,
    userId: socket.userId
  });

  // Cleanup empty rooms
  if (roomState.participants.size === 0) {
    rooms.delete(roomId);
  }

  try {
    // Update participant record
    await supabaseAdmin
      .from('room_participants')
      .update({ left_at: new Date().toISOString() })
      .eq('room_id', roomId)
      .eq('user_id', socket.userId)
      .is('left_at', null);

    // Update online status
    await supabaseAdmin
      .from('profiles')
      .update({ is_online: false, last_seen: new Date().toISOString() })
      .eq('id', socket.userId);
  } catch (err) {
    logger.error('disconnect cleanup error', { message: err.message });
  }
}

module.exports = { initSocketServer };
