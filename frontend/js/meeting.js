/**
 * ConnectHub — Meeting Room Application
 * Orchestrates WebRTC, Socket.io, Chat, Whiteboard, File Sharing
 */
import { ConnectHubAuth } from './auth.js';
import { WebRTCManager } from './webrtc.js';
import { SocketManager } from './socketClient.js';
import { Whiteboard } from './whiteboard.js';
import {
  showToast, hideLoader, setLoaderStatus, escapeHtml,
  formatTime, formatFileSize, getFileIcon, getInitials,
  getAvatarColor, copyToClipboard, formatDuration, materialIcon
} from './utils.js';

export class MeetingApp {
  constructor() {
    this.auth = new ConnectHubAuth();
    this.session = null;
    this.user = null;
    this.profile = null;

    this.roomCode = null;
    this.roomId = null;
    this.roomData = null;

    this.socket = null;
    this.webrtc = null;
    this.whiteboard = null;

    // State
    this.isHost = false;
    this.isMuted = false;
    this.isVideoOff = false;
    this.isScreenSharing = false;
    this.isHandRaised = false;
    this.unreadChatCount = 0;
    this.currentSidebarTab = 'participants';
    this.sidebarOpen = false;
    this.presentationMode = null; // 'whiteboard', 'screenshare', or null
    this.presentationPresenter = null; // socketId or 'local'
    this._pendingFileRequests = new Map();

    // Participants: socketId -> { userId, profile, isMuted, isVideoOff, isScreenSharing }
    this.participants = new Map();

    // Timer
    this._timerStart = null;
    this._timerInterval = null;

    // Typing
    this._typingTimeout = null;
    this._typingUsers = new Map();
  }

  async init() {
    try {
      setLoaderStatus('Checking authentication...');
      this.session = await this.auth.getSession();
      if (!this.session) {
        window.location.replace('login.html');
        return;
      }
      this.user = this.session.user;

      // Get room code from URL
      const params = new URLSearchParams(window.location.search);
      this.roomCode = params.get('room')?.toUpperCase();
      if (!this.roomCode) {
        showToast('error', 'No room code specified');
        setTimeout(() => window.location.replace('dashboard.html'), 2000);
        return;
      }

      setLoaderStatus('Loading room details...');
      await this.loadRoomData();

      setLoaderStatus('Requesting camera and microphone...');
      await this.initLocalMedia();

      // Show lobby
      hideLoader();
      this._showLobby();
    } catch (err) {
      console.error('[Meeting] Init error:', err);
      showToast('error', 'Failed to load meeting', err.message);
      setLoaderStatus('Error: ' + err.message);
      setTimeout(() => window.location.replace('dashboard.html'), 3000);
    }
  }

  async loadRoomData() {
    const params = new URLSearchParams(window.location.search);
    const roomPw = params.get('pw') || '';
    const pwQuery = roomPw ? `?password=${encodeURIComponent(roomPw)}` : '';
    const data = await this.auth.apiCall('GET', `/rooms/${this.roomCode}${pwQuery}`);
    this.roomData = data.room;
    this.roomId = data.room.id;

    // Load profile
    const profileData = await this.auth.apiCall('GET', '/profiles/me');
    this.profile = profileData.profile;
  }

  async initLocalMedia() {
    try {
      this.socket = new SocketManager(this.session.access_token);
      this.webrtc = new WebRTCManager(this.socket);

      const stream = await this.webrtc.getLocalStream();

      // Check track presence to set default mute/video state
      const hasAudio = stream.getAudioTracks().length > 0;
      const hasVideo = stream.getVideoTracks().length > 0;

      this.isMuted = !hasAudio;
      this.isVideoOff = !hasVideo;

      // Set lobby preview
      const lobbyVideo = document.getElementById('lobbyVideo');
      if (lobbyVideo && hasVideo) {
        lobbyVideo.srcObject = stream;
        lobbyVideo.style.display = 'block';
        document.getElementById('lobbyAvatarPlaceholder').style.display = 'none';
      } else {
        document.getElementById('lobbyAvatarPlaceholder').style.display = 'flex';
        this._setAvatarContent(document.getElementById('lobbyAvatar'));
      }

      // Update lobby control buttons
      const micBtn = document.getElementById('lobbyMicBtn');
      if (micBtn) {
        micBtn.classList.toggle('muted', this.isMuted);
        micBtn.innerHTML = `${materialIcon(this.isMuted ? 'mic_off' : 'mic')}<span class="control-label">${this.isMuted ? 'Unmute' : 'Mute'}</span>`;
      }
      const camBtn = document.getElementById('lobbyCamBtn');
      if (camBtn) {
        camBtn.classList.toggle('video-off', this.isVideoOff);
        camBtn.innerHTML = `${materialIcon(this.isVideoOff ? 'videocam_off' : 'videocam')}<span class="control-label">${this.isVideoOff ? 'Start' : 'Stop'}</span>`;
      }

      await this._populateDeviceSelects();
    } catch (err) {
      console.warn('[Meeting] Media access limited:', err.message);
      this.isMuted = true;
      this.isVideoOff = true;
      document.getElementById('lobbyAvatarPlaceholder').style.display = 'flex';
      this._setAvatarContent(document.getElementById('lobbyAvatar'));
    }
  }

  async _populateDeviceSelects() {
    try {
      const devices = await this.webrtc.getAvailableDevices();
      this._populateSelect('audioDeviceSelect', devices.audio, 'audioinput');
      this._populateSelect('videoDeviceSelect', devices.video, 'videoinput');
      this._populateSelect('speakerDeviceSelect', devices.speaker, 'audiooutput');
    } catch {}
  }

  _populateSelect(selectId, devices, kind) {
    const select = document.getElementById(selectId);
    if (!select || !devices.length) return;
    select.innerHTML = devices.map(d =>
      `<option value="${escapeHtml(d.deviceId)}">${escapeHtml(d.label || kind)}</option>`
    ).join('');
  }

  _showLobby() {
    const lobby = document.getElementById('lobbyScreen');
    if (!lobby) return;
    lobby.classList.remove('hidden');

    // Populate lobby info
    document.getElementById('lobbyRoomTitle').textContent = this.roomData?.title || 'Meeting';
    document.getElementById('lobbyRoomCode').textContent = `Room Code: ${this.roomCode}`;

    // Lobby controls
    document.getElementById('lobbyMicBtn')?.addEventListener('click', async () => {
      this.isMuted = !this.isMuted;
      try {
        await this.webrtc?.toggleAudio(this.isMuted);
        const btn = document.getElementById('lobbyMicBtn');
        btn.classList.toggle('muted', this.isMuted);
        btn.innerHTML = `${materialIcon(this.isMuted ? 'mic_off' : 'mic')}<span class="control-label">${this.isMuted ? 'Unmute' : 'Mute'}</span>`;
      } catch (err) {
        this.isMuted = true;
        showToast('error', 'Microphone Access Denied', err.message);
      }
    });

    document.getElementById('lobbyCamBtn')?.addEventListener('click', async () => {
      this.isVideoOff = !this.isVideoOff;
      try {
        await this.webrtc?.toggleVideo(this.isVideoOff);
        const btn = document.getElementById('lobbyCamBtn');
        btn.classList.toggle('video-off', this.isVideoOff);
        btn.innerHTML = `${materialIcon(this.isVideoOff ? 'videocam_off' : 'videocam')}<span class="control-label">${this.isVideoOff ? 'Start' : 'Stop'}</span>`;
        const lobbyVideo = document.getElementById('lobbyVideo');
        const placeholder = document.getElementById('lobbyAvatarPlaceholder');
        if (lobbyVideo) lobbyVideo.style.display = this.isVideoOff ? 'none' : 'block';
        if (placeholder) placeholder.style.display = this.isVideoOff ? 'flex' : 'none';
      } catch (err) {
        this.isVideoOff = true;
        showToast('error', 'Camera Access Denied', err.message);
      }
    });

    // Join button
    document.getElementById('joinMeetingBtn')?.addEventListener('click', () => {
      this._joinMeeting();
    });
  }

  async _joinMeeting() {
    const btn = document.getElementById('joinMeetingBtn');
    const btnText = document.getElementById('joinMeetingBtnText');
    const spinner = document.getElementById('joinSpinner');

    btn.disabled = true;
    btnText.textContent = 'Requesting Entry...';
    spinner.classList.remove('hidden');

    try {
      this.isHost = this.roomData.host_id === this.user.id;

      // Connect Socket.io
      this.socket.connect();
      this._setupSocketHandlers();

      // Wait for socket connection
      await new Promise((resolve, reject) => {
        const unsub = this.socket.on('connect', () => {
          unsub();
          resolve();
        });
        setTimeout(() => reject(new Error('Socket connection timeout')), 10000);
      });

      // Join the room. The server will respond with 'admission-approved' or 'waiting-in-lobby'
      this.socket.joinRoom(this.roomId, this.roomCode);

    } catch (err) {
      showToast('error', 'Failed to join meeting', err.message);
      btn.disabled = false;
      btnText.textContent = 'Join Meeting';
      spinner.classList.add('hidden');
    }
  }

  _setupMeetingUI() {
    const titleEl = document.getElementById('meetingTitleDisplay');
    const codeEl = document.getElementById('meetingCodeDisplay');
    const controlsCode = document.getElementById('controlsRoomCode');

    if (titleEl) titleEl.textContent = this.roomData?.title || 'Meeting';
    if (codeEl) {
      codeEl.textContent = this.roomCode;
      codeEl.addEventListener('click', async () => {
        await copyToClipboard(`${window.location.origin}/pages/meeting.html?room=${this.roomCode}`);
        showToast('success', 'Meeting link copied!');
      });
    }
    if (controlsCode) controlsCode.textContent = this.roomCode;

    // Add self to participants panel
    this._addParticipantToPanel(null, this.user.id, this.profile, true);

    // Show host end call button if host
    if (this.isHost) {
      document.getElementById('endMeetingBtn')?.classList.remove('hidden');
    }

    // Initialize ResizeObserver to recalculate grid layout when container resizes
    const container = document.getElementById('videoGridContainer');
    if (container) {
      this._resizeObserver = new ResizeObserver(() => {
        this._recalculateVideoGrid();
      });
      this._resizeObserver.observe(container);
    }
  }

  _startTimer() {
    this._timerStart = Date.now();
    const timerEl = document.getElementById('meetingTimer');
    this._timerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - this._timerStart) / 1000);
      if (timerEl) timerEl.textContent = formatDuration(elapsed);
    }, 1000);
  }

  // ── Video Tiles ──────────────────────────────────────────────

  _addLocalVideoTile() {
    const grid = document.getElementById('videoGrid');
    if (!grid) return;

    const tile = this._createVideoTile('local', this.user.id, this.profile, true);
    grid.appendChild(tile);

    // Attach local stream
    const video = tile.querySelector('video');
    if (video && this.webrtc.localStream) {
      video.srcObject = this.webrtc.localStream;
    }

    if (this.isVideoOff) {
      video.style.display = 'none';
      tile.querySelector('.video-avatar').classList.remove('hidden');
    }

    this._updateGridLayout();
  }

  _addRemoteVideoTile(socketId, userId, profile, stream) {
    const grid = document.getElementById('videoGrid');
    if (!grid) return;

    // Remove existing tile if any
    document.getElementById(`tile-${socketId}`)?.remove();

    const tile = this._createVideoTile(socketId, userId, profile, false);
    grid.appendChild(tile);

    const video = tile.querySelector('video');
    const isSharing = this.presentationMode === 'screenshare' && this.presentationPresenter === socketId;
    if (video && stream) {
      video.srcObject = stream;
      if (isSharing) {
        video.style.display = 'none';
        tile.querySelector('.video-avatar').classList.remove('hidden');
      } else {
        video.style.display = 'block';
        tile.querySelector('.video-avatar').classList.add('hidden');
      }
    }

    this._updateGridLayout();
  }

  _createVideoTile(id, userId, profile, isLocal) {
    const name = profile?.full_name || profile?.username || 'User';
    const initials = getInitials(name);
    const color = getAvatarColor(name);
    const isParticipantHost = isLocal ? this.isHost : (this.participants.get(id)?.isHost || false);
    const hostLabel = isParticipantHost ? ' (Host)' : '';

    const tile = document.createElement('div');
    tile.className = `video-tile ${isLocal ? 'local-tile' : ''}`;
    tile.id = `tile-${id}`;
    tile.dataset.socketId = id;
    tile.dataset.userId = userId;

    tile.innerHTML = `
      <div class="video-avatar">
        <div class="avatar avatar-lg" style="background:${color}">${initials}</div>
        <div class="video-avatar-name">${escapeHtml(name)}${hostLabel}</div>
      </div>
      <video autoplay ${isLocal ? 'muted' : ''} playsinline class="${isLocal ? '' : 'remote'}"></video>
      <div class="tile-overlay"></div>
      <div class="tile-info">
        <span class="tile-name">${escapeHtml(name)}${hostLabel}${isLocal ? ' (You)' : ''}</span>
        <span class="tile-badges">
          <span class="tile-badge ${this.isMuted && isLocal ? 'muted' : ''}" id="badge-mic-${id}">${materialIcon(this.isMuted && isLocal ? 'mic_off' : 'mic')}</span>
        </span>
      </div>
    `;

    return tile;
  }

  _removeVideoTile(socketId) {
    document.getElementById(`tile-${socketId}`)?.remove();
    this._updateGridLayout();
  }

  _updateGridLayout() {
    const grid = document.getElementById('videoGrid');
    if (!grid) return;
    const count = grid.querySelectorAll('.video-tile').length;
    grid.dataset.count = count <= 9 ? count : 'large';
    
    this._recalculateVideoGrid();
  }

  _recalculateVideoGrid() {
    const container = document.getElementById('videoGridContainer');
    const grid = document.getElementById('videoGrid');
    if (!container || !grid) return;

    const tiles = Array.from(grid.querySelectorAll('.video-tile'));
    const count = tiles.length;
    if (count === 0) return;

    // Check if presentation mode is active
    const stage = document.getElementById('meetingStage') || document.querySelector('.meeting-stage');
    if (stage && stage.classList.contains('presentation-active')) {
      // In presentation mode, let CSS handle sidebar/bottom-strip thumbnails
      tiles.forEach(tile => {
        tile.style.width = '';
        tile.style.height = '';
      });
      grid.style.removeProperty('--cols');
      grid.style.removeProperty('--rows');
      return;
    }

    const containerWidth = container.clientWidth;
    const containerHeight = container.clientHeight;
    if (containerWidth <= 0 || containerHeight <= 0) return;

    const gap = 12;
    const aspect = 16 / 9;

    let bestCols = 1;
    let bestRows = 1;
    let bestWidth = 0;
    let bestHeight = 0;
    let maxArea = 0;

    for (let cols = 1; cols <= count; cols++) {
      const rows = Math.ceil(count / cols);
      
      const cellWidth = (containerWidth - (cols - 1) * gap) / cols;
      const cellHeight = (containerHeight - (rows - 1) * gap) / rows;
      
      if (cellWidth <= 0 || cellHeight <= 0) continue;

      let w = cellWidth;
      let h = cellWidth / aspect;
      if (h > cellHeight) {
        h = cellHeight;
        w = cellHeight * aspect;
      }

      const area = w * h;
      if (area > maxArea) {
        maxArea = area;
        bestCols = cols;
        bestRows = rows;
        bestWidth = w;
        bestHeight = h;
      }
    }

    grid.style.setProperty('--cols', bestCols);
    grid.style.setProperty('--rows', bestRows);
    
    tiles.forEach(tile => {
      tile.style.width = `${Math.floor(bestWidth)}px`;
      tile.style.height = `${Math.floor(bestHeight)}px`;
    });
  }

  _setPresentationMode(type, presenter = null) {
    this.presentationMode = type;
    this.presentationPresenter = presenter;

    const stage = document.getElementById('meetingStage') || document.querySelector('.meeting-stage');
    const presenterStage = document.getElementById('presenterStage');
    const wbContainer = document.getElementById('whiteboardPresenterContainer');
    const ssContainer = document.getElementById('screensharePresenterContainer');

    if (!stage || !presenterStage) return;

    stage.classList.add('presentation-active');
    presenterStage.classList.remove('hidden');

    if (type === 'whiteboard') {
      wbContainer?.classList.remove('hidden');
      ssContainer?.classList.add('hidden');
      setTimeout(() => this.whiteboard?._resize(), 100);
    } else if (type === 'screenshare') {
      wbContainer?.classList.add('hidden');
      ssContainer?.classList.remove('hidden');

      // Bind screen stream to presenter video
      const presVideo = document.getElementById('presenterVideo');
      const presName = document.getElementById('presenterName');
      
      if (presVideo) {
        let stream = null;
        let pName = 'Someone';
        if (presenter === 'local') {
          stream = this.webrtc.screenStream || this.webrtc.localStream;
          pName = 'You';
        } else if (presenter) {
          const tile = document.getElementById(`tile-${presenter}`);
          const tileVideo = tile?.querySelector('video');
          if (tileVideo && tileVideo.srcObject) {
            stream = tileVideo.srcObject;
          }
          const p = this.participants.get(presenter);
          if (p) pName = p.profile?.full_name || p.profile?.username || 'Participant';

          // Hide video in remote presenter's small tile and show avatar
          if (tile) {
            if (tileVideo) tileVideo.style.display = 'none';
            const avatar = tile.querySelector('.video-avatar');
            if (avatar) avatar.classList.remove('hidden');
          }
        }
        
        presVideo.srcObject = stream;
        presVideo.play().catch(() => {});
        if (presName) presName.textContent = `${pName} is presenting screen`;
      }
    }
    this._updateGridLayout();
  }

  _clearPresentationMode() {
    const prevPresenter = this.presentationPresenter;
    this.presentationMode = null;
    this.presentationPresenter = null;

    const stage = document.getElementById('meetingStage') || document.querySelector('.meeting-stage');
    const presenterStage = document.getElementById('presenterStage');
    const wbContainer = document.getElementById('whiteboardPresenterContainer');
    const ssContainer = document.getElementById('screensharePresenterContainer');

    if (stage) stage.classList.remove('presentation-active');
    if (presenterStage) presenterStage.classList.add('hidden');

    wbContainer?.classList.add('hidden');
    ssContainer?.classList.add('hidden');

    const presVideo = document.getElementById('presenterVideo');
    if (presVideo) presVideo.srcObject = null;

    // Restore remote presenter's small tile video element
    if (prevPresenter && prevPresenter !== 'local') {
      const tile = document.getElementById(`tile-${prevPresenter}`);
      if (tile) {
        const p = this.participants.get(prevPresenter);
        const isVideoOff = p ? p.isVideoOff : false;
        const video = tile.querySelector('video');
        const avatar = tile.querySelector('.video-avatar');
        if (video) video.style.display = isVideoOff ? 'none' : 'block';
        if (avatar) avatar.classList.toggle('hidden', !isVideoOff);
      }
    }

    this._updateGridLayout();
  }

  // ── Socket Handlers ──────────────────────────────────────────

  _setupSocketHandlers() {
    const socket = this.socket;

    // Existing participants (sent on join)
    socket.on('room-participants', ({ participants }) => {
      participants.forEach(p => {
        this.participants.set(p.socketId, p);
        this._addParticipantToPanel(p.socketId, p.userId, p.profile, false);
        this._addRemoteVideoTile(p.socketId, p.userId, p.profile, null);
        // Initiate WebRTC offers for existing participants
        this.webrtc.createOffer(p.socketId);
      });
      this._updateParticipantCount();
    });

    // New user joined
    socket.on('user-connected', ({ socketId, userId, profile, isHost }) => {
      this.participants.set(socketId, { socketId, userId, profile, isHost });
      this._addParticipantToPanel(socketId, userId, profile, false);
      this._addRemoteVideoTile(socketId, userId, profile, null);
      this._updateParticipantCount();
      this._appendSystemMessage(`${profile?.full_name || profile?.username || 'Someone'} joined the meeting`);
      showToast('info', `${profile?.full_name || 'User'} joined`);
    });

    // User left
    socket.on('user-disconnected', ({ socketId, userId }) => {
      const p = this.participants.get(socketId);
      if (p) {
        this._appendSystemMessage(`${p.profile?.full_name || 'Someone'} left the meeting`);
      }
      this.participants.delete(socketId);
      this._removeVideoTile(socketId);
      document.getElementById(`participant-${socketId}`)?.remove();
      this._updateParticipantCount();
      if (this.presentationPresenter === socketId) {
        this._clearPresentationMode();
      }
    });

    // WebRTC signals
    socket.on('offer', ({ offer, fromSocketId, fromUserId, fromProfile }) => {
      this.webrtc.handleOffer(fromSocketId, offer, fromProfile);
    });

    socket.on('answer', ({ answer, fromSocketId }) => {
      this.webrtc.handleAnswer(fromSocketId, answer);
    });

    socket.on('ice-candidate', ({ candidate, fromSocketId }) => {
      this.webrtc.handleICECandidate(fromSocketId, candidate);
    });

    // Remote media state
    socket.on('user-media-state', ({ socketId, isMuted, isVideoOff }) => {
      const p = this.participants.get(socketId);
      if (p) {
        if (isMuted !== undefined) p.isMuted = isMuted;
        if (isVideoOff !== undefined) p.isVideoOff = isVideoOff;
      }
      this._updateTileBadges(socketId, isMuted, isVideoOff);
    });

    // Active speaker
    socket.on('user-speaking', ({ socketId, isSpeaking }) => {
      const tile = document.getElementById(`tile-${socketId}`);
      if (tile) tile.classList.toggle('speaking', isSpeaking);
    });

    // Screen share
    socket.on('screen-share-started', ({ socketId, userId, profile }) => {
      const tile = document.getElementById(`tile-${socketId}`);
      if (tile) {
        tile.classList.add('screen-share');
        tile.insertAdjacentHTML('afterbegin', `<div class="screen-share-banner">${materialIcon('screen_share')} ${escapeHtml(profile?.full_name || 'User')} is sharing screen</div>`);
      }
      showToast('info', `${profile?.full_name || 'User'} started screen share`);
      setTimeout(() => {
        this._setPresentationMode('screenshare', socketId);
        
        // Auto refresh the video element on screen share start to avoid frozen feed
        const video = tile?.querySelector('video');
        if (video && video.srcObject) {
          video.srcObject = video.srcObject;
          video.play().catch(() => {});
        }
      }, 600);
    });

    socket.on('screen-share-stopped', ({ socketId }) => {
      const tile = document.getElementById(`tile-${socketId}`);
      if (tile) {
        tile.classList.remove('screen-share');
        tile.querySelector('.screen-share-banner')?.remove();
      }
      if (this.presentationMode === 'screenshare' && this.presentationPresenter === socketId) {
        this._clearPresentationMode();
      }
      
      // Auto refresh the video element on screen share stop to restore webcam immediately
      const video = tile?.querySelector('video');
      if (video && video.srcObject) {
        video.srcObject = video.srcObject;
        video.play().catch(() => {});
      }
    });

    // Whiteboard Toggle
    socket.on('whiteboard-toggle-event', ({ active, presenter, username, socketId }) => {
      if (active) {
        const presId = presenter === 'local' ? socketId : presenter;
        this._setPresentationMode('whiteboard', presId);
        showToast('info', `${username || 'Someone'} activated whiteboard`);
        
        // Auto sync/refresh whiteboard content history for remote users
        setTimeout(() => {
          this.whiteboard?.requestSync();
        }, 300);
      } else {
        this._clearPresentationMode();
        showToast('info', 'Whiteboard session closed');
      }
    });

    // Chat
    socket.on('chat-message', ({ message }) => {
      this._appendChatMessage(message);
      if (this.currentSidebarTab !== 'chat' || !this.sidebarOpen) {
        this.unreadChatCount++;
        this._updateChatBadge();
      }
    });

    socket.on('user-typing', ({ socketId, userId, profile }) => {
      if (userId === this.user.id) return;
      this._typingUsers.set(socketId, profile?.full_name || 'Someone');
      this._updateTypingIndicator();
    });

    socket.on('user-stopped-typing', ({ socketId }) => {
      this._typingUsers.delete(socketId);
      this._updateTypingIndicator();
    });

    // Whiteboard handled by Whiteboard class

    // File shared
    socket.on('file-shared', ({ userId, profile, fileData }) => {
      if (userId !== this.user.id) {
        showToast('info', `${profile?.full_name || 'User'} shared a file`, fileData.name);
        this._addFileToPanel(fileData);
      }
    });

    // Reactions — server broadcasts to ALL including sender so no local echo needed
    socket.on('reaction', ({ socketId, emoji }) => {
      // Determine the DOM tile id: server sends socket.id; for local user that matches socket.id too
      const tileId = socketId === this.socket.socket?.id ? 'local' : socketId;
      this._showReaction(tileId, emoji);
    });

    // Hand raised — server broadcasts to ALL including sender
    socket.on('hand-raised', ({ socketId, profile, raised }) => {
      // Determine tile id
      const tileId = socketId === this.socket.socket?.id ? 'local' : socketId;
      const tile = document.getElementById(`tile-${tileId}`);
      if (tile) {
        if (raised) {
          if (!document.getElementById(`hand-${tileId}`)) {
            const handSpan = document.createElement('span');
            handSpan.className = 'tile-badge hand-badge';
            handSpan.id = `hand-${tileId}`;
            handSpan.textContent = '✋';
            tile.querySelector('.tile-badges')?.appendChild(handSpan);
          }
          if (tileId !== 'local') {
            showToast('info', `${profile?.full_name || 'User'} raised their hand ✋`);
          }
        } else {
          document.getElementById(`hand-${tileId}`)?.remove();
        }
      }
      // Update participant panel indicator
      const pItem = document.getElementById(`participant-${tileId}`);
      if (pItem) {
        let handEl = pItem.querySelector('.hand-indicator');
        if (raised && !handEl) {
          handEl = document.createElement('span');
          handEl.className = 'hand-indicator';
          handEl.textContent = '✋';
          handEl.style.cssText = 'margin-left:auto; font-size:0.9rem';
          pItem.appendChild(handEl);
        } else if (!raised && handEl) {
          handEl.remove();
        }
      }
    });

    // Disconnection / error
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') {
        showToast('warning', 'Disconnected from server', 'Reconnecting...');
      }
    });

    // Lobby, admissions, presentation state and kicks
    socket.on('waiting-in-lobby', () => {
      document.getElementById('lobbyJoinCard')?.classList.add('hidden');
      document.getElementById('lobbyWaitingCard')?.classList.remove('hidden');
    });

    socket.on('admission-approved', () => {
      // Prevent double initialization if already in meeting
      if (!document.getElementById('meetingLayout').classList.contains('hidden')) {
        return;
      }
      
      document.getElementById('lobbyScreen').classList.add('hidden');
      document.getElementById('meetingLayout').classList.remove('hidden');

      this._setupMeetingUI();
      this._startTimer();
      this._addLocalVideoTile();
      this._setupWebRTCCallbacks();
      this._setupWhiteboard();
      this._loadChatHistory();
      this._setupMeetingControls();
    });

    socket.on('admission-denied', () => {
      showToast('error', 'Admission Denied', 'The host has denied your request to join this meeting.');
      setTimeout(() => {
        this._endCall();
      }, 3000);
    });

    socket.on('admission-requested', ({ profile }) => {
      if (!this.isHost) return;
      const name = profile?.full_name || profile?.username || 'Guest';
      showToast('info', 'Admission Requested', `${name} is waiting in the lobby.`);
    });

    socket.on('pending-list', ({ pending }) => {
      this._updateJoinRequestsList(pending);
    });

    socket.on('kicked', (data) => {
      const reason = data?.reason || 'You have been removed from the meeting by the host.';
      showToast('warning', 'Meeting Ended', reason);
      setTimeout(() => {
        this._endCall();
      }, 3000);
    });

    socket.on('presentation-state', (state) => {
      if (state) {
        const isLocal = state.presenter === this.socket.socket?.id;
        const presenterId = isLocal ? 'local' : state.presenter;
        this._setPresentationMode(state.type, presenterId);
        if (state.type === 'whiteboard') {
          setTimeout(() => this.whiteboard?.requestSync(), 500);
        }
      } else {
        this._clearPresentationMode();
      }
    });

    socket.on('file-access-request', ({ requesterSocketId, requesterProfile, fileId, fileName, roomId }) => {
      const requesterName = requesterProfile?.full_name || requesterProfile?.username || 'Participant';
      const initials = getInitials(requesterName);
      const avatarColor = getAvatarColor(requesterName);

      let toastContainer = document.getElementById('toast-container');
      if (!toastContainer) {
        toastContainer = document.createElement('div');
        toastContainer.id = 'toast-container';
        document.body.appendChild(toastContainer);
      }

      const toastId = `access-req-${requesterSocketId}-${fileId}`;
      document.getElementById(toastId)?.remove();

      const toastHtml = `
        <div class="toast file-request-toast" id="${toastId}" style="flex-direction: column; gap: 10px; width: 320px; border-left: 3px solid var(--brand-primary); padding: 16px; position: relative; pointer-events: all; text-align: left;">
          <div style="display: flex; align-items: center; gap: 10px; width: 100%;">
            <div class="avatar avatar-sm" style="background:${avatarColor}">${initials}</div>
            <div style="flex: 1; min-width: 0;">
              <div style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary);" class="truncate">${escapeHtml(requesterName)}</div>
              <div style="font-size: 0.75rem; color: var(--text-secondary);">Requests file access</div>
            </div>
          </div>
          <div style="font-size: 0.8rem; background: rgba(255,255,255,0.05); padding: 8px 12px; border-radius: var(--radius-sm); width: 100%; border: 1px solid var(--border-color); word-break: break-all;" class="truncate" title="${escapeHtml(fileName)}">
            📁 ${escapeHtml(fileName)}
          </div>
          <div style="display: flex; gap: 8px; width: 100%; margin-top: 4px;">
            <button class="btn btn-primary btn-sm accept-btn" style="flex: 1; font-size: 0.75rem; min-height: auto; padding: 6px 12px;">Accept</button>
            <button class="btn btn-secondary btn-sm deny-btn" style="flex: 1; font-size: 0.75rem; min-height: auto; padding: 6px 12px; color: var(--danger); border-color: rgba(239,68,68,0.2)">Deny</button>
          </div>
          <div style="position: absolute; bottom: 0; left: 0; width: 100%; height: 3px; background: rgba(255,255,255,0.1); border-bottom-left-radius: var(--radius-lg); border-bottom-right-radius: var(--radius-lg); overflow: hidden;">
            <div class="timeline-bar" style="height: 100%; width: 100%; background: var(--brand-primary); transition: width 15s linear;"></div>
          </div>
        </div>
      `;

      toastContainer.insertAdjacentHTML('beforeend', toastHtml);
      const toastEl = document.getElementById(toastId);
      
      setTimeout(() => {
        const bar = toastEl.querySelector('.timeline-bar');
        if (bar) bar.style.width = '0%';
      }, 50);

      const cleanup = () => {
        clearTimeout(autoDenyTimeout);
        if (toastEl) {
          toastEl.classList.add('removing');
          setTimeout(() => toastEl.remove(), 300);
        }
      };

      const autoDenyTimeout = setTimeout(() => {
        this.socket.denyFileAccess({ requesterSocketId, fileId, reason: 'Request timed out' });
        cleanup();
      }, 15000);

      toastEl.querySelector('.accept-btn').addEventListener('click', () => {
        this.socket.approveFileAccess({ requesterSocketId, fileId });
        cleanup();
      });

      toastEl.querySelector('.deny-btn').addEventListener('click', () => {
        this.socket.denyFileAccess({ requesterSocketId, fileId, reason: 'Access denied by owner' });
        cleanup();
      });
    });

    socket.on('file-access-response', (data) => {
      this._handleFileAccessResponse(data);
    });
  }

  _updateJoinRequestsList(pendingList) {
    const container = document.getElementById('joinRequestsSection');
    const list = document.getElementById('joinRequestsList');
    if (!container || !list) return;

    if (!this.isHost || !pendingList || pendingList.length === 0) {
      container.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    container.classList.remove('hidden');
    list.innerHTML = pendingList.map(p => {
      const name = p.profile?.full_name || p.profile?.username || 'Guest';
      return `
        <div class="request-item" id="req-${p.socketId}">
          <span class="request-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
          <div class="request-actions">
            <button class="req-btn approve" data-socket-id="${p.socketId}" title="Approve">${materialIcon('check')}</button>
            <button class="req-btn deny" data-socket-id="${p.socketId}" title="Deny">${materialIcon('close')}</button>
          </div>
        </div>
      `;
    }).join('');

    // Attach listeners
    list.querySelectorAll('.req-btn.approve').forEach(btn => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.socketId;
        this.socket.approveAdmission(sid);
      });
    });

    list.querySelectorAll('.req-btn.deny').forEach(btn => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.socketId;
        this.socket.denyAdmission(sid);
      });
    });
  }

  _setupWebRTCCallbacks() {
    this.webrtc.onRemoteStream = (socketId, stream) => {
      const p = this.participants.get(socketId);
      this._addRemoteVideoTile(socketId, p?.userId, p?.profile, stream);
      if (this.presentationMode === 'screenshare' && this.presentationPresenter === socketId) {
        const presVideo = document.getElementById('presenterVideo');
        if (presVideo) {
          presVideo.srcObject = stream;
          presVideo.play().catch(() => {});
        }
      }
    };

    this.webrtc.onPeerDisconnected = (socketId) => {
      this._removeVideoTile(socketId);
    };

    this.webrtc.onSpeakingChange = (id, isSpeaking) => {
      const tileId = id === 'local' ? 'local' : id;
      const tile = document.getElementById(`tile-${tileId}`);
      if (tile) tile.classList.toggle('speaking', isSpeaking);
    };
  }

  // ── Meeting Controls ─────────────────────────────────────────

  _setupMeetingControls() {
    // Microphone
    document.getElementById('micBtn')?.addEventListener('click', async () => {
      this.isMuted = !this.isMuted;
      try {
        await this.webrtc?.toggleAudio(this.isMuted);
        this.socket.sendMediaState(this.isMuted, this.isVideoOff);
        this._updateMicBtn();
      } catch (err) {
        this.isMuted = true;
        showToast('error', 'Microphone Access Denied', err.message);
      }
    });

    // Camera
    document.getElementById('cameraBtn')?.addEventListener('click', async () => {
      this.isVideoOff = !this.isVideoOff;
      try {
        await this.webrtc?.toggleVideo(this.isVideoOff);
        this.socket.sendMediaState(this.isMuted, this.isVideoOff);
        this._updateCameraBtn();
        this._updateLocalVideoDisplay();
      } catch (err) {
        this.isVideoOff = true;
        showToast('error', 'Camera Access Denied', err.message);
      }
    });

    // Screen share
    document.getElementById('screenShareBtn')?.addEventListener('click', () => {
      this._toggleScreenShare();
    });

    // Reactions
    document.getElementById('reactionBtn')?.addEventListener('click', () => {
      document.getElementById('reactionsModal')?.classList.toggle('hidden');
    });
    document.querySelectorAll('[data-emoji]').forEach(btn => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.emoji;
        this.socket.sendReaction(emoji);
        this._showReaction('local', emoji);
        document.getElementById('reactionsModal')?.classList.add('hidden');
      });
    });

    // Hand raise
    document.getElementById('raiseHandBtn')?.addEventListener('click', () => {
      this.isHandRaised = !this.isHandRaised;
      this.socket.sendRaiseHand(this.isHandRaised);
      const btn = document.getElementById('raiseHandBtn');
      btn.classList.toggle('active', this.isHandRaised);
    });

    // End call (Leave Meeting)
    document.getElementById('endCallBtn')?.addEventListener('click', () => {
      if (confirm('Leave this meeting?')) this._endCall();
    });

    // End meeting for everyone (Host only)
    document.getElementById('endMeetingBtn')?.addEventListener('click', () => {
      if (confirm('End this meeting for everyone?')) {
        this.socket.endMeetingEveryone();
        this._endCall();
      }
    });

    // Sidebar tabs
    const toggleSidebar = (tab) => {
      const sidebar = document.getElementById('meetingSidebar');
      if (this.sidebarOpen && this.currentSidebarTab === tab) {
        sidebar.classList.add('collapsed');
        this.sidebarOpen = false;
      } else {
        sidebar.classList.remove('collapsed');
        this.sidebarOpen = true;
        this.currentSidebarTab = tab;
        this._activateSidebarTab(tab);
      }
    };

    document.getElementById('participantsToggleBtn')?.addEventListener('click', () => toggleSidebar('participants'));
    document.getElementById('chatToggleBtn')?.addEventListener('click', () => {
      toggleSidebar('chat');
      if (this.sidebarOpen) {
        this.unreadChatCount = 0;
        this._updateChatBadge();
      }
    });
    document.getElementById('whiteboardToggleBtn')?.addEventListener('click', () => {
      if (this.presentationMode === 'whiteboard') {
        this._clearPresentationMode();
        this.socket.sendWhiteboardToggle(this.roomId, false);
      } else {
        this._setPresentationMode('whiteboard', 'local');
        this.socket.sendWhiteboardToggle(this.roomId, true, 'local', this.profile?.full_name || this.profile?.username);
        this.whiteboard?.requestSync();
      }
    });
    document.getElementById('filesToggleBtn')?.addEventListener('click', () => toggleSidebar('files'));

    document.getElementById('headerParticipantsBtn')?.addEventListener('click', () => toggleSidebar('participants'));
    document.getElementById('headerChatBtn')?.addEventListener('click', () => {
      toggleSidebar('chat');
      if (this.sidebarOpen) { this.unreadChatCount = 0; this._updateChatBadge(); }
    });
    document.getElementById('closeSidebarBtn')?.addEventListener('click', () => {
      document.getElementById('meetingSidebar')?.classList.add('collapsed');
      this.sidebarOpen = false;
    });

    document.querySelectorAll('.sidebar-tab[data-tab]').forEach(tab => {
      tab.addEventListener('click', () => {
        this.currentSidebarTab = tab.dataset.tab;
        this._activateSidebarTab(tab.dataset.tab);
        if (tab.dataset.tab === 'chat') {
          this.unreadChatCount = 0;
          this._updateChatBadge();
        }
      });
    });

    // Chat input
    this._setupChatInput();

    // File upload in files panel
    this._setupFileUpload();

    // Close reactions on outside click
    document.addEventListener('click', (e) => {
      const modal = document.getElementById('reactionsModal');
      if (modal && !modal.classList.contains('hidden') &&
          !e.target.closest('#reactionBtn') && !e.target.closest('#reactionsModal')) {
        modal.classList.add('hidden');
      }
    });

    // Synchronize initial device control button states
    this._updateMicBtn();
    this._updateCameraBtn();
    this._updateLocalVideoDisplay();
  }

  _activateSidebarTab(tab) {
    document.querySelectorAll('.sidebar-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    document.querySelectorAll('.panel-content').forEach(p => p.classList.toggle('active', p.id === `${tab}Panel`));
    if (tab === 'whiteboard' && this.whiteboard) {
      setTimeout(() => this.whiteboard._resize(), 100);
    }
  }

  _updateMicBtn() {
    const btn = document.getElementById('micBtn');
    const icon = document.getElementById('micIcon');
    const label = document.getElementById('micLabel');
    if (btn) btn.classList.toggle('muted', this.isMuted);
    if (icon) icon.textContent = this.isMuted ? 'mic_off' : 'mic';
    if (label) label.textContent = this.isMuted ? 'Unmute' : 'Mute';
    // Update local tile badge
    const badge = document.getElementById('badge-mic-local');
    if (badge) { badge.innerHTML = materialIcon(this.isMuted ? 'mic_off' : 'mic'); badge.classList.toggle('muted', this.isMuted); }
  }

  _updateCameraBtn() {
    const btn = document.getElementById('cameraBtn');
    const icon = document.getElementById('cameraIcon');
    const label = document.getElementById('cameraLabel');
    if (btn) btn.classList.toggle('video-off', this.isVideoOff);
    if (icon) icon.textContent = this.isVideoOff ? 'videocam_off' : 'videocam';
    if (label) label.textContent = this.isVideoOff ? 'Start' : 'Stop';
  }

  _updateLocalVideoDisplay() {
    const tile = document.getElementById('tile-local');
    if (!tile) return;
    const video = tile.querySelector('video');
    const avatar = tile.querySelector('.video-avatar');
    if (video) video.style.display = this.isVideoOff ? 'none' : 'block';
    if (avatar) avatar.classList.toggle('hidden', !this.isVideoOff);
  }

  _updateTileBadges(socketId, isMuted, isVideoOff) {
    const badge = document.getElementById(`badge-mic-${socketId}`);
    if (badge && isMuted !== undefined) {
      badge.innerHTML = materialIcon(isMuted ? 'mic_off' : 'mic');
      badge.classList.toggle('muted', isMuted);
    }

    const pstatusMic = document.getElementById(`pstatus-mic-${socketId}`);
    if (pstatusMic && isMuted !== undefined) {
      pstatusMic.textContent = isMuted ? 'mic_off' : 'mic';
      pstatusMic.classList.toggle('muted', isMuted);
    }

    if (isVideoOff !== undefined) {
      const tile = document.getElementById(`tile-${socketId}`);
      if (tile) {
        const isSharing = this.presentationMode === 'screenshare' && this.presentationPresenter === socketId;
        const video = tile.querySelector('video');
        const avatar = tile.querySelector('.video-avatar');
        if (video) video.style.display = (isVideoOff || isSharing) ? 'none' : 'block';
        if (avatar) avatar.classList.toggle('hidden', !(isVideoOff || isSharing));
      }
    }
  }

  async _toggleScreenShare() {
    if (!this.isScreenSharing) {
      try {
        const stream = await this.webrtc.startScreenShare(() => {
          this.isScreenSharing = false;
          this.socket.sendScreenShareStopped();
          this._updateScreenShareBtn();
          if (this.presentationMode === 'screenshare' && this.presentationPresenter === 'local') {
            this._clearPresentationMode();
          }
        });
        this.isScreenSharing = true;
        this.socket.sendScreenShareStarted();
        this._updateScreenShareBtn();
        showToast('info', 'Screen sharing started', 'Others can see your screen');
        this._setPresentationMode('screenshare', 'local');
      } catch (err) {
        showToast('error', 'Screen share failed', err.message);
      }
    } else {
      await this.webrtc.stopScreenShare();
      this.isScreenSharing = false;
      this.socket.sendScreenShareStopped();
      this._updateScreenShareBtn();
      if (this.presentationMode === 'screenshare' && this.presentationPresenter === 'local') {
        this._clearPresentationMode();
      }
    }
  }

  _updateScreenShareBtn() {
    const btn = document.getElementById('screenShareBtn');
    const icon = document.getElementById('screenShareIcon');
    const label = document.getElementById('screenShareLabel');
    if (btn) btn.classList.toggle('sharing', this.isScreenSharing);
    if (icon) icon.textContent = this.isScreenSharing ? 'stop_screen_share' : 'screen_share';
    if (label) label.textContent = this.isScreenSharing ? 'Stop' : 'Share';
  }

  _endCall() {
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    clearInterval(this._timerInterval);
    this.webrtc?.disconnectAll();
    this.socket?.leaveRoom();
    window.location.replace('dashboard.html');
  }

  // ── Participants ─────────────────────────────────────────────

  _addParticipantToPanel(socketId, userId, profile, isLocal) {
    const list = document.getElementById('participantsList');
    if (!list) return;
    const name = profile?.full_name || profile?.username || 'User';
    const initials = getInitials(name);
    const color = getAvatarColor(name);
    const isParticipantHost = isLocal ? this.isHost : (this.participants.get(socketId)?.isHost || false);
    const hostLabel = isParticipantHost ? ' <span class="participant-host" style="font-size:0.65rem; color:#818cf8; background:rgba(129,140,248,0.15); padding:2px 6px; border-radius:20px; font-weight:600; margin-left:4px;">Host</span>' : '';

    const item = document.createElement('div');
    item.className = 'participant-item';
    item.id = `participant-${socketId || 'local'}`;

    const kickBtnHtml = (this.isHost && !isLocal)
      ? `<button class="kick-btn" data-socket-id="${socketId}" title="Remove from meeting">${materialIcon('person_remove')}</button>`
      : '';

    item.innerHTML = `
      <div class="avatar avatar-sm" style="background:${color}">${initials}</div>
      <span class="participant-name" style="display:inline-flex; align-items:center;">${escapeHtml(name)}${hostLabel}</span>
      ${isLocal ? '<span class="participant-you">You</span>' : ''}
      <div class="participant-status" style="display:flex; align-items:center; gap:6px;">
        <span class="status-icon mi" id="pstatus-mic-${socketId || 'local'}">mic</span>
        ${kickBtnHtml}
      </div>
    `;
    list.appendChild(item);

    if (this.isHost && !isLocal) {
      item.querySelector('.kick-btn')?.addEventListener('click', () => {
        if (confirm(`Remove ${name} from the meeting?`)) {
          this.socket.kickParticipant(socketId);
        }
      });
    }
  }

  _updateParticipantCount() {
    const count = this.participants.size + 1; // +1 for local
    const el = document.getElementById('participantCount');
    if (el) el.textContent = count;
  }

  // ── Chat ─────────────────────────────────────────────────────

  _setupChatInput() {
    const input = document.getElementById('chatInput');
    const sendBtn = document.getElementById('chatSendBtn');

    const send = () => {
      const content = input?.value.trim();
      if (!content) return;
      this.socket.sendChatMessage(this.roomId, content, 'text');
      input.value = '';
      input.style.height = 'auto';
      this.socket.sendTypingStop();
      clearTimeout(this._typingTimeout);
    };

    sendBtn?.addEventListener('click', send);
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });

    // Auto-resize textarea
    input?.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 120) + 'px';

      // Typing indicator
      this.socket.sendTypingStart();
      clearTimeout(this._typingTimeout);
      this._typingTimeout = setTimeout(() => {
        this.socket.sendTypingStop();
      }, 2000);
    });

    // File attachment
    document.getElementById('chatFileInput')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      await this._shareFileInChat(file);
      e.target.value = '';
    });
  }

  async _shareFileInChat(file) {
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('room_id', this.roomId);
      const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${this.session.access_token}` },
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      this.socket.sendChatMessage(this.roomId, `Shared file: ${file.name}`, 'file', {
        url: data.file.public_url,
        name: file.name,
        size: file.size,
        type: file.type
      });

      this.socket.sendFileShared(this.roomId, {
        id: data.file.id,
        name: file.name,
        size: file.size,
        type: file.type,
        url: data.file.public_url
      });
    } catch (err) {
      showToast('error', 'File share failed', err.message);
    }
  }

  _appendChatMessage(message) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    const isOwn = message.sender_id === this.user.id;
    const profile = message.profiles;
    const name = profile?.full_name || profile?.username || 'User';

    const div = document.createElement('div');
    div.className = `chat-message ${isOwn ? 'own' : ''}`;

    const fileContent = message.file_url ? `
      <a class="msg-file" href="${escapeHtml(message.file_url)}" target="_blank" rel="noopener noreferrer" download>
        <span class="msg-file-icon">${getFileIcon(null)}</span>
        <div class="msg-file-info">
          <div class="msg-file-name">${escapeHtml(message.file_name || 'File')}</div>
          <div class="msg-file-size">${message.file_size ? formatFileSize(message.file_size) : ''}</div>
        </div>
        ${materialIcon('download')}
      </a>
    ` : '';

    div.innerHTML = `
      <div class="msg-bubble">
        ${!isOwn ? `<div class="msg-sender">${escapeHtml(name)}</div>` : ''}
        <div class="msg-text">${escapeHtml(message.content)}</div>
        ${fileContent}
        <div class="msg-time">${formatTime(message.created_at)}</div>
      </div>
    `;

    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
  }

  _appendSystemMessage(text) {
    const container = document.getElementById('chatMessages');
    if (!container) return;
    const div = document.createElement('div');
    div.className = 'chat-message system';
    div.innerHTML = `<span class="system-text">${escapeHtml(text)}</span>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
  }

  _updateTypingIndicator() {
    const indicator = document.getElementById('typingIndicator');
    if (!indicator) return;
    const names = Array.from(this._typingUsers.values());
    if (names.length === 0) {
      indicator.innerHTML = '';
    } else {
      const text = names.length === 1
        ? `${escapeHtml(names[0])} is typing`
        : `${names.length} people are typing`;
      indicator.innerHTML = `${text}<span class="typing-dots"><span></span><span></span><span></span></span>`;
    }
  }

  _updateChatBadge() {
    const badges = document.querySelectorAll('#chatBadge, #chatControlBadge, #chatUnreadCount');
    badges.forEach(b => {
      if (b) {
        b.textContent = this.unreadChatCount;
        b.classList.toggle('hidden', this.unreadChatCount === 0);
      }
    });
  }

  async _loadChatHistory() {
    try {
      const data = await this.auth.apiCall('GET', `/rooms/${this.roomId}/messages?limit=50`);
      const messages = data.messages || [];
      messages.forEach(m => this._appendChatMessage(m));
    } catch (err) {
      console.warn('Failed to load chat history:', err.message);
    }
  }

  // ── Whiteboard ───────────────────────────────────────────────

  _setupWhiteboard() {
    const canvas = document.getElementById('whiteboard-canvas');
    if (!canvas || !this.socket || !this.roomId) return;

    this.whiteboard = new Whiteboard(canvas, this.socket, this.roomId, this.user.id);

    // Toolbar buttons
    document.querySelectorAll('.wb-tool-btn[data-tool]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.wb-tool-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.whiteboard.setTool(btn.dataset.tool);
      });
    });

    document.getElementById('wbColorInput')?.addEventListener('input', (e) => {
      this.whiteboard.setColor(e.target.value);
    });

    document.getElementById('wbSizeInput')?.addEventListener('input', (e) => {
      this.whiteboard.setSize(e.target.value);
    });

    document.getElementById('wbUndoBtn')?.addEventListener('click', () => {
      this.whiteboard.undo();
    });

    document.getElementById('wbClearBtn')?.addEventListener('click', () => {
      if (confirm('Clear the whiteboard for everyone?')) {
        this.whiteboard.clear(true);
      }
    });

    // Request sync when opening whiteboard
    // Handled in trigger toggle instead
  }

  // ── Files Panel ──────────────────────────────────────────────

  _setupFileUpload() {
    const zone = document.getElementById('filesUploadZone');
    const input = document.getElementById('filesInput');

    zone?.addEventListener('click', () => input?.click());
    input?.addEventListener('change', (e) => {
      Array.from(e.target.files).forEach(f => this._uploadFileToPanel(f));
      e.target.value = '';
    });

    // Drag and drop
    zone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('drag-over');
    });
    zone?.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone?.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      Array.from(e.dataTransfer.files).forEach(f => this._uploadFileToPanel(f));
    });

    // Load existing files
    this._loadRoomFiles();
  }

  async _uploadFileToPanel(file) {
    try {
      showToast('info', 'Uploading...', file.name);
      const formData = new FormData();
      formData.append('file', file);
      formData.append('room_id', this.roomId);

      const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${this.session.access_token}` },
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      this._addFileToPanel({
        id: data.file.id,
        name: file.name,
        size: file.size,
        type: file.type,
        url: data.file.public_url,
        uploader_id: data.file.uploader_id,
        room_id: data.file.room_id
      });

      this.socket.sendFileShared(this.roomId, {
        id: data.file.id,
        name: file.name,
        size: file.size,
        type: file.type,
        url: data.file.public_url,
        uploader_id: data.file.uploader_id,
        room_id: data.file.room_id
      });
      showToast('success', 'File shared!', file.name);
    } catch (err) {
      showToast('error', 'Upload failed', err.message);
    }
  }

  async _loadRoomFiles() {
    try {
      const data = await this.auth.apiCall('GET', `/rooms/${this.roomId}/files`);
      (data.files || []).forEach(f => this._addFileToPanel({
        id: f.id,
        name: f.file_name,
        size: f.file_size,
        type: f.file_type,
        url: f.public_url,
        uploader_id: f.uploader_id,
        room_id: f.room_id
      }));
    } catch {}
  }

  _addFileToPanel(fileData) {
    const list = document.getElementById('filesList');
    if (!list) return;
    const icon = getFileIcon(fileData.type);
    const item = document.createElement('div');
    item.className = 'file-item';

    const isOwnFile = fileData.uploader_id === this.user?.id;
    let actionHtml = '';

    if (isOwnFile) {
      actionHtml = `<a href="${escapeHtml(fileData.url)}" target="_blank" rel="noopener noreferrer" download class="file-dl-btn" data-tooltip="Download">${materialIcon('download')}</a>`;
    } else {
      actionHtml = `
        <button class="btn btn-primary btn-sm save-file-btn" 
          data-file-id="${fileData.id}" 
          data-file-name="${escapeHtml(fileData.name)}" 
          data-owner-id="${fileData.uploader_id}" 
          data-file-url="${escapeHtml(fileData.url)}" 
          style="padding:4px 8px; font-size:0.72rem; border-radius:6px; min-height:auto; display:flex; align-items:center; gap:4px">
          ${materialIcon('save')} Save
        </button>
      `;
    }

    item.innerHTML = `
      <span class="file-icon">${icon}</span>
      <div class="file-info" style="flex: 1; min-width: 0; text-align: left;">
        <div class="file-name" title="${escapeHtml(fileData.name)}">${escapeHtml(fileData.name)}</div>
        <div class="file-meta">${formatFileSize(fileData.size)}</div>
      </div>
      <div class="file-action-container" style="margin-left: 8px;">
        ${actionHtml}
      </div>
    `;
    list.appendChild(item);

    const saveBtn = item.querySelector('.save-file-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        this._requestFileAccess(fileData, saveBtn);
      });
    }
  }

  _requestFileAccess(fileData, button) {
    if (this._pendingFileRequests.has(fileData.id)) return;

    button.disabled = true;
    button.innerHTML = `<span class="spinner spinner-sm"></span> Requesting...`;

    this.socket.requestFileAccess({
      roomId: this.roomId,
      fileId: fileData.id,
      fileName: fileData.name,
      ownerId: fileData.uploader_id
    });

    const timeoutId = setTimeout(() => {
      this._handleFileAccessResponse({
        fileId: fileData.id,
        approved: false,
        error: 'Request timed out'
      });
    }, 16000);

    this._pendingFileRequests.set(fileData.id, {
      timeoutId,
      button,
      fileData
    });
  }

  _handleFileAccessResponse({ fileId, approved, error }) {
    const req = this._pendingFileRequests.get(fileId);
    if (!req) return;

    clearTimeout(req.timeoutId);
    this._pendingFileRequests.delete(fileId);

    const btn = req.button;
    const file = req.fileData;

    if (approved) {
      showToast('success', 'Access Granted', `Saving ${file.name}...`);
      btn.innerHTML = `${materialIcon('check')} Saved`;
      btn.style.background = 'var(--success)';
      btn.style.borderColor = 'var(--success)';
      btn.style.cursor = 'default';
      btn.disabled = true;

      this.auth.apiCall('POST', '/files/access', {
        file_id: file.id,
        room_id: this.roomId
      }).then(() => {
        const a = document.createElement('a');
        a.href = file.url;
        a.target = '_blank';
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }).catch(err => {
        console.error('Failed to log file access:', err);
      });
    } else {
      showToast('error', 'Access Denied', error || 'The owner denied file access.');
      btn.disabled = false;
      btn.innerHTML = `${materialIcon('save')} Save`;
    }
  }

  // ── Reactions ────────────────────────────────────────────────

  _showReaction(socketId, emoji) {
    const overlay = document.getElementById('reactionsOverlay');
    if (!overlay) return;
    const el = document.createElement('div');
    el.className = 'floating-reaction';
    el.textContent = emoji;
    el.style.left = (20 + Math.random() * 60) + '%';
    overlay.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  // ── Avatar helper ────────────────────────────────────────────

  _setAvatarContent(el) {
    if (!el) return;
    const name = this.profile?.full_name || this.profile?.username || 'User';
    if (this.profile?.avatar_url) {
      el.innerHTML = `<img src="${this.profile.avatar_url}" alt="${escapeHtml(name)}" />`;
    } else {
      el.textContent = getInitials(name);
      el.style.background = getAvatarColor(name);
    }
  }
}
