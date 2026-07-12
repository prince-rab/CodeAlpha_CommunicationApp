const { supabaseAdmin } = require('../config/supabase');
const { logger } = require('../utils/logger');

/**
 * ConnectHub Socket.io Server
 * Handles: WebRTC signaling, chat, whiteboard, file sharing, presence
 */

// In-memory room state (peer connections, participants)
const rooms = new Map(); // roomId -> { participants: Map<socketId, userInfo>, pendingParticipants: Map<socketId, userInfo>, approvedUserIds: Set<userId>, presentation: Object }

function getRoomState(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      participants: new Map(),
      pendingParticipants: new Map(),
      approvedUserIds: new Set(),
      presentation: null
    });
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

  const executeJoinRoom = async (socket, targetRoomId, roomState, isHost) => {
    if (isHost && roomState.hostDisconnectTimeout) {
      clearTimeout(roomState.hostDisconnectTimeout);
      delete roomState.hostDisconnectTimeout;
    }

    const userInfo = {
      socketId: socket.id,
      userId: socket.userId,
      profile: socket.userProfile,
      isHost,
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
      profile: socket.userProfile,
      isHost
    });

    // Send existing participants to the new joiner
    const existingParticipants = Array.from(roomState.participants.entries())
      .filter(([sid]) => sid !== socket.id)
      .map(([, info]) => info);

    socket.emit('room-participants', { participants: existingParticipants });

    // Notify applicant they are approved
    socket.emit('admission-approved');

    // Send current active presentation state if any
    socket.emit('presentation-state', roomState.presentation);

    // Update DB participant record
    await supabaseAdmin
      .from('room_participants')
      .upsert({
        room_id: targetRoomId,
        user_id: socket.userId,
        role: isHost ? 'host' : 'participant',
        joined_at: new Date().toISOString(),
        left_at: null
      }, { onConflict: 'room_id,user_id' });

    // Update online status
    await supabaseAdmin
      .from('profiles')
      .update({ is_online: true })
      .eq('id', socket.userId);

    logger.socket('join-room-success', { userId: socket.userId, roomId: targetRoomId });
  };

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

        const { data: room, error: roomErr } = await supabaseAdmin
          .from('meeting_rooms')
          .select('id, host_id')
          .eq('id', targetRoomId)
          .single();

        if (roomErr || !room) {
          socket.emit('error', { message: 'Room not found' });
          return;
        }

        const isHost = room.host_id === socket.userId;
        const roomState = getRoomState(targetRoomId);

        // Host joins directly. Non-hosts need approval unless already approved
        if (isHost || roomState.approvedUserIds.has(socket.userId)) {
          await executeJoinRoom(socket, targetRoomId, roomState, isHost);

          if (isHost) {
            // Send pending participants list to host upon joining
            socket.emit('pending-list', { pending: Array.from(roomState.pendingParticipants.values()) });
          }
        } else {
          // Put in lobby
          const applicantInfo = {
            socketId: socket.id,
            userId: socket.userId,
            profile: socket.userProfile,
            roomId: targetRoomId
          };
          roomState.pendingParticipants.set(socket.id, applicantInfo);
          socket.roomId = targetRoomId;

          socket.emit('waiting-in-lobby');

          // Notify existing hosts in room
          const hostSockets = Array.from(roomState.participants.entries())
            .filter(([, info]) => info.isHost)
            .map(([sid]) => sid);

          hostSockets.forEach(sid => {
            io.to(sid).emit('admission-requested', {
              socketId: socket.id,
              userId: socket.userId,
              profile: socket.userProfile
            });
            io.to(sid).emit('pending-list', { pending: Array.from(roomState.pendingParticipants.values()) });
          });

          logger.socket('join-room-lobby', { userId: socket.userId, roomId: targetRoomId });
        }
      } catch (err) {
        logger.error('join-room error', { message: err.message });
        socket.emit('error', { message: 'Failed to join room' });
      }
    });

    // ── HOST APPROVALS ─────────────────────────────────────────

    socket.on('approve-admission', async ({ targetSocketId }) => {
      try {
        if (!socket.roomId) return;
        const roomState = getRoomState(socket.roomId);

        // Verify caller is host
        const hostInfo = roomState.participants.get(socket.id);
        if (!hostInfo || !hostInfo.isHost) {
          socket.emit('error', { message: 'Only hosts can approve admission' });
          return;
        }

        const applicantInfo = roomState.pendingParticipants.get(targetSocketId);
        if (!applicantInfo) return;

        // Approve and delete from pending
        roomState.approvedUserIds.add(applicantInfo.userId);
        roomState.pendingParticipants.delete(targetSocketId);

        const applicantSocket = io.sockets.sockets.get(targetSocketId);
        if (applicantSocket) {
          await executeJoinRoom(applicantSocket, socket.roomId, roomState, false);
        }

        // Notify hosts of updated pending list
        const hostSockets = Array.from(roomState.participants.entries())
          .filter(([, info]) => info.isHost)
          .map(([sid]) => sid);

        hostSockets.forEach(sid => {
          io.to(sid).emit('pending-list', { pending: Array.from(roomState.pendingParticipants.values()) });
        });
      } catch (err) {
        logger.error('approve-admission error', { message: err.message });
      }
    });

    socket.on('deny-admission', ({ targetSocketId }) => {
      try {
        if (!socket.roomId) return;
        const roomState = getRoomState(socket.roomId);

        // Verify caller is host
        const hostInfo = roomState.participants.get(socket.id);
        if (!hostInfo || !hostInfo.isHost) {
          socket.emit('error', { message: 'Only hosts can deny admission' });
          return;
        }

        if (roomState.pendingParticipants.has(targetSocketId)) {
          roomState.pendingParticipants.delete(targetSocketId);
          io.to(targetSocketId).emit('admission-denied');
        }

        // Notify hosts of updated pending list
        const hostSockets = Array.from(roomState.participants.entries())
          .filter(([, info]) => info.isHost)
          .map(([sid]) => sid);

        hostSockets.forEach(sid => {
          io.to(sid).emit('pending-list', { pending: Array.from(roomState.pendingParticipants.values()) });
        });
      } catch (err) {
        logger.error('deny-admission error', { message: err.message });
      }
    });

    socket.on('kick-participant', ({ targetSocketId }) => {
      try {
        if (!socket.roomId) return;
        const roomState = getRoomState(socket.roomId);

        // Verify caller is host
        const hostInfo = roomState.participants.get(socket.id);
        if (!hostInfo || !hostInfo.isHost) {
          socket.emit('error', { message: 'Only hosts can kick participants' });
          return;
        }

        const targetInfo = roomState.participants.get(targetSocketId);
        if (!targetInfo) return;

        // Revoke approval
        roomState.approvedUserIds.delete(targetInfo.userId);

        const targetSocket = io.sockets.sockets.get(targetSocketId);
        if (targetSocket) {
          targetSocket.emit('kicked');
          targetSocket.disconnect();
        }
      } catch (err) {
        logger.error('kick-participant error', { message: err.message });
      }
    });

    socket.on('end-meeting-everyone', async () => {
      try {
        if (!socket.roomId) return;
        const roomState = getRoomState(socket.roomId);

        // Verify caller is host
        const hostInfo = roomState.participants.get(socket.id);
        if (!hostInfo || !hostInfo.isHost) {
          socket.emit('error', { message: 'Only hosts can end the meeting' });
          return;
        }

        // Kick all remaining participants
        io.to(socket.roomId).emit('kicked', { reason: 'The meeting has been ended by the host.' });

        // Update database to mark room ended
        try {
          await supabaseAdmin
            .from('meeting_rooms')
            .update({ is_active: false, ended_at: new Date().toISOString() })
            .eq('id', socket.roomId);
        } catch (dbErr) {
          logger.error('Failed to end room in DB:', dbErr);
        }

        // Clean up memory
        roomState.participants.clear();
        rooms.delete(socket.roomId);

        logger.socket('end-meeting-everyone-success', { userId: socket.userId, roomId: socket.roomId });
      } catch (err) {
        logger.error('end-meeting-everyone error', { message: err.message });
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
      if (roomState) {
        if (roomState.participants.has(socket.id)) {
          roomState.participants.get(socket.id).isScreenSharing = true;
        }
        roomState.presentation = {
          type: 'screenshare',
          presenter: socket.id,
          username: socket.userProfile?.full_name || socket.userProfile?.username
        };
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
      if (roomState) {
        if (roomState.participants.has(socket.id)) {
          roomState.participants.get(socket.id).isScreenSharing = false;
        }
        if (roomState.presentation && roomState.presentation.type === 'screenshare' && roomState.presentation.presenter === socket.id) {
          roomState.presentation = null;
        }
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

      const roomState = getRoomState(targetRoomId);
      roomState.presentation = active ? {
        type: 'whiteboard',
        presenter: presenter === 'local' ? socket.id : presenter,
        username: username || socket.userProfile?.full_name || socket.userProfile?.username
      } : null;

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

    // ── FILE ACCESS REQUEST & PERMISSION ────────────────────────

    socket.on('request-file-access', ({ roomId, fileId, fileName, ownerId }) => {
      const targetRoomId = roomId || socket.roomId;
      if (!targetRoomId) return;

      const roomState = getRoomState(targetRoomId);
      if (!roomState) return;

      // Find the socket of the file owner in the same room
      const ownerSocketEntry = Array.from(roomState.participants.entries())
        .find(([sid, info]) => info.userId === ownerId);

      if (!ownerSocketEntry) {
        // Owner is not in the room, deny automatically
        socket.emit('file-access-response', {
          fileId,
          approved: false,
          error: 'File owner is not in the meeting room'
        });
        return;
      }

      const [ownerSocketId] = ownerSocketEntry;
      io.to(ownerSocketId).emit('file-access-request', {
        requesterSocketId: socket.id,
        requesterProfile: socket.userProfile,
        fileId,
        fileName,
        roomId: targetRoomId
      });
    });

    socket.on('approve-file-access', ({ requesterSocketId, fileId }) => {
      io.to(requesterSocketId).emit('file-access-response', {
        fileId,
        approved: true
      });
    });

    socket.on('deny-file-access', ({ requesterSocketId, fileId, reason }) => {
      io.to(requesterSocketId).emit('file-access-response', {
        fileId,
        approved: false,
        error: reason || 'Access denied by owner'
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
  const userInfo = roomState.participants.get(socket.id);
  const wasHost = userInfo ? userInfo.isHost : false;

  // If they were pending in the lobby, remove them and notify hosts
  if (roomState.pendingParticipants.has(socket.id)) {
    roomState.pendingParticipants.delete(socket.id);
    const hostSockets = Array.from(roomState.participants.entries())
      .filter(([, info]) => info.isHost)
      .map(([sid]) => sid);

    hostSockets.forEach(sid => {
      io.to(sid).emit('admission-cancelled', { socketId: socket.id });
      io.to(sid).emit('pending-list', { pending: Array.from(roomState.pendingParticipants.values()) });
    });
    return;
  }

  // Clear presentation if this user was presenting
  if (roomState.presentation && roomState.presentation.presenter === socket.id) {
    roomState.presentation = null;
    socket.to(roomId).emit('screen-share-stopped', { socketId: socket.id, userId: socket.userId });
    socket.to(roomId).emit('whiteboard-toggle-event', { active: false });
  }

  roomState.participants.delete(socket.id);

  // Notify others in room
  socket.to(roomId).emit('user-disconnected', {
    socketId: socket.id,
    userId: socket.userId
  });

  if (wasHost) {
    logger.socket('host-disconnected-leave-active', { userId: socket.userId, roomId });
  }

  // Cleanup empty rooms (only if host didn't trigger deletion yet)
  if (roomState.participants.size === 0 && roomState.pendingParticipants.size === 0) {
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
