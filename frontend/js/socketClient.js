/**
 * ConnectHub — Socket.io Client Manager
 * Wraps all Socket.io event emission and reception
 */
import { SOCKET_URL } from './config.js';

export class SocketManager {
  constructor(token) {
    this.token = token;
    this.socket = null;
    this._handlers = new Map();
  }

  connect() {
    // Load Socket.io from CDN
    if (!window.io) {
      throw new Error('Socket.io client not loaded. Include socket.io CDN script.');
    }

    this.socket = window.io(SOCKET_URL, {
      auth: { token: this.token },
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
      reconnectionDelay: 2000,
      timeout: 10000
    });

    this.socket.on('connect', () => {
      console.log('[Socket] Connected:', this.socket.id);
      this._emit('connect');
    });

    this.socket.on('disconnect', (reason) => {
      console.warn('[Socket] Disconnected:', reason);
      this._emit('disconnect', reason);
    });

    this.socket.on('connect_error', (err) => {
      console.error('[Socket] Connection error:', err.message);
      this._emit('connect_error', err);
    });

    this.socket.on('error', (err) => {
      console.error('[Socket] Error:', err);
      this._emit('error', err);
    });

    // Proxy all server events to handlers
    const serverEvents = [
      'room-participants', 'user-connected', 'user-disconnected',
      'offer', 'answer', 'ice-candidate',
      'user-media-state', 'user-speaking',
      'screen-share-started', 'screen-share-stopped',
      'chat-message', 'user-typing', 'user-stopped-typing',
      'whiteboard-draw', 'whiteboard-clear', 'whiteboard-sync', 'whiteboard-toggle-event',
      'file-shared', 'reaction', 'hand-raised',
      'waiting-in-lobby', 'admission-approved', 'admission-denied',
      'admission-requested', 'admission-cancelled', 'pending-list', 'kicked', 'presentation-state',
      'file-access-request', 'file-access-response'
    ];

    serverEvents.forEach(event => {
      this.socket.on(event, (data) => this._emit(event, data));
    });

    return this;
  }

  // ── Event Bus ────────────────────────────────────────────────

  on(event, handler) {
    if (!this._handlers.has(event)) this._handlers.set(event, []);
    this._handlers.get(event).push(handler);
    return () => this.off(event, handler); // Returns unsubscribe fn
  }

  off(event, handler) {
    const handlers = this._handlers.get(event);
    if (handlers) {
      const idx = handlers.indexOf(handler);
      if (idx !== -1) handlers.splice(idx, 1);
    }
  }

  _emit(event, data) {
    const handlers = this._handlers.get(event);
    if (handlers) handlers.forEach(h => h(data));
  }

  // ── Room Events ──────────────────────────────────────────────

  joinRoom(roomId, roomCode) {
    this.socket?.emit('join-room', { roomId, roomCode });
  }

  leaveRoom() {
    this.socket?.emit('leave-room');
    this.socket?.disconnect();
  }

  // ── Admission & Kick Emitters ────────────────────────────────

  approveAdmission(targetSocketId) {
    this.socket?.emit('approve-admission', { targetSocketId });
  }

  denyAdmission(targetSocketId) {
    this.socket?.emit('deny-admission', { targetSocketId });
  }

  kickParticipant(targetSocketId) {
    this.socket?.emit('kick-participant', { targetSocketId });
  }

  endMeetingEveryone() {
    this.socket?.emit('end-meeting-everyone');
  }

  // ── WebRTC Signaling ─────────────────────────────────────────

  sendOffer(targetSocketId, offer) {
    this.socket?.emit('offer', { targetSocketId, offer });
  }

  sendAnswer(targetSocketId, answer) {
    this.socket?.emit('answer', { targetSocketId, answer });
  }

  sendICECandidate(targetSocketId, candidate) {
    this.socket?.emit('ice-candidate', { targetSocketId, candidate });
  }

  // ── Media State ──────────────────────────────────────────────

  sendMediaState(isMuted, isVideoOff) {
    this.socket?.emit('media-state-change', { isMuted, isVideoOff });
  }

  sendSpeaking(isSpeaking) {
    this.socket?.emit('speaking', { isSpeaking });
  }

  // ── Screen Share ─────────────────────────────────────────────

  sendScreenShareStarted() {
    this.socket?.emit('screen-share-started');
  }

  sendScreenShareStopped() {
    this.socket?.emit('screen-share-stopped');
  }

  // ── Chat ─────────────────────────────────────────────────────

  sendChatMessage(roomId, content, messageType = 'text', fileData = null) {
    this.socket?.emit('chat-message', { roomId, content, messageType, fileData });
  }

  sendTypingStart() {
    this.socket?.emit('typing-start');
  }

  sendTypingStop() {
    this.socket?.emit('typing-stop');
  }

  // ── Whiteboard ───────────────────────────────────────────────

  sendWhiteboardDraw(roomId, eventData) {
    this.socket?.emit('whiteboard-draw', { roomId, eventData });
  }

  sendWhiteboardClear(roomId) {
    this.socket?.emit('whiteboard-clear', { roomId });
  }

  requestWhiteboardSync(roomId) {
    this.socket?.emit('whiteboard-sync-request', { roomId });
  }

  sendWhiteboardToggle(roomId, active, presenter = null, username = null) {
    this.socket?.emit('whiteboard-toggle', { roomId, active, presenter, username });
  }

  // ── File ─────────────────────────────────────────────────────

  sendFileShared(roomId, fileData) {
    this.socket?.emit('file-shared', { roomId, fileData });
  }

  requestFileAccess({ roomId, fileId, fileName, ownerId }) {
    this.socket?.emit('request-file-access', { roomId, fileId, fileName, ownerId });
  }

  approveFileAccess({ requesterSocketId, fileId }) {
    this.socket?.emit('approve-file-access', { requesterSocketId, fileId });
  }

  denyFileAccess({ requesterSocketId, fileId, reason }) {
    this.socket?.emit('deny-file-access', { requesterSocketId, fileId, reason });
  }

  // ── Reactions ────────────────────────────────────────────────

  sendReaction(emoji) {
    this.socket?.emit('reaction', { emoji });
  }

  // ── Hand Raise ───────────────────────────────────────────────

  sendRaiseHand(raised) {
    this.socket?.emit('raise-hand', { raised });
  }

  isConnected() {
    return this.socket?.connected || false;
  }
}
