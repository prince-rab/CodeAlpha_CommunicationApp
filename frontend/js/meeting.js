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
    this.isMuted = false;
    this.isVideoOff = false;
    this.isScreenSharing = false;
    this.isHandRaised = false;
    this.unreadChatCount = 0;
    this.currentSidebarTab = 'participants';
    this.sidebarOpen = false;
    this.presentationMode = null; // 'whiteboard', 'screenshare', or null
    this.presentationPresenter = null; // socketId or 'local'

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

      // Set lobby preview
      const lobbyVideo = document.getElementById('lobbyVideo');
      if (lobbyVideo && stream.getVideoTracks().length) {
        lobbyVideo.srcObject = stream;
        lobbyVideo.style.display = 'block';
        document.getElementById('lobbyAvatarPlaceholder').style.display = 'none';
      } else {
        document.getElementById('lobbyAvatarPlaceholder').style.display = 'flex';
        this._setAvatarContent(document.getElementById('lobbyAvatar'));
      }

      await this._populateDeviceSelects();
    } catch (err) {
      console.warn('[Meeting] Media access limited:', err.message);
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
    document.getElementById('lobbyMicBtn')?.addEventListener('click', () => {
      this.isMuted = !this.isMuted;
      this.webrtc?.toggleAudio(this.isMuted);
      const btn = document.getElementById('lobbyMicBtn');
      btn.classList.toggle('muted', this.isMuted);
      btn.innerHTML = `${materialIcon(this.isMuted ? 'mic_off' : 'mic')}<span class="control-label">${this.isMuted ? 'Unmute' : 'Mute'}</span>`;
    });

    document.getElementById('lobbyCamBtn')?.addEventListener('click', () => {
      this.isVideoOff = !this.isVideoOff;
      this.webrtc?.toggleVideo(this.isVideoOff);
      const btn = document.getElementById('lobbyCamBtn');
      btn.classList.toggle('video-off', this.isVideoOff);
      btn.innerHTML = `${materialIcon(this.isVideoOff ? 'videocam_off' : 'videocam')}<span class="control-label">${this.isVideoOff ? 'Start' : 'Stop'}</span>`;
      const lobbyVideo = document.getElementById('lobbyVideo');
      const placeholder = document.getElementById('lobbyAvatarPlaceholder');
      if (lobbyVideo) lobbyVideo.style.display = this.isVideoOff ? 'none' : 'block';
      if (placeholder) placeholder.style.display = this.isVideoOff ? 'flex' : 'none';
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
    btnText.textContent = 'Joining...';
    spinner.classList.remove('hidden');

    try {
      // Hide lobby, show meeting UI
      document.getElementById('lobbyScreen').classList.add('hidden');
      document.getElementById('meetingLayout').classList.remove('hidden');

      this._setupMeetingUI();
      this._startTimer();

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

      // Add local video tile
      this._addLocalVideoTile();

      // Join the room
      this.socket.joinRoom(this.roomId, this.roomCode);

      // Setup WebRTC callbacks
      this._setupWebRTCCallbacks();

      // Setup whiteboard
      this._setupWhiteboard();

      // Load chat history
      this._loadChatHistory();

      // Setup controls
      this._setupMeetingControls();

    } catch (err) {
      showToast('error', 'Failed to join meeting', err.message);
      document.getElementById('lobbyScreen').classList.remove('hidden');
      document.getElementById('meetingLayout').classList.add('hidden');
    } finally {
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
    if (video && stream) {
      video.srcObject = stream;
      video.style.display = 'block';
      tile.querySelector('.video-avatar').classList.add('hidden');
    }

    this._updateGridLayout();
  }

  _createVideoTile(id, userId, profile, isLocal) {
    const name = profile?.full_name || profile?.username || 'User';
    const initials = getInitials(name);
    const color = getAvatarColor(name);

    const tile = document.createElement('div');
    tile.className = `video-tile ${isLocal ? 'local-tile' : ''}`;
    tile.id = `tile-${id}`;
    tile.dataset.socketId = id;
    tile.dataset.userId = userId;

    tile.innerHTML = `
      <div class="video-avatar">
        <div class="avatar avatar-lg" style="background:${color}">${initials}</div>
        <div class="video-avatar-name">${escapeHtml(name)}</div>
      </div>
      <video autoplay ${isLocal ? 'muted' : ''} playsinline class="${isLocal ? '' : 'remote'}"></video>
      <div class="tile-overlay"></div>
      <div class="tile-info">
        <span class="tile-name">${escapeHtml(name)}${isLocal ? ' (You)' : ''}</span>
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
          const tileVideo = document.querySelector(`#tile-${presenter} video`);
          if (tileVideo && tileVideo.srcObject) {
            stream = tileVideo.srcObject;
          }
          const p = this.participants.get(presenter);
          if (p) pName = p.profile?.full_name || p.profile?.username || 'Participant';
        }
        
        presVideo.srcObject = stream;
        presVideo.play().catch(() => {});
        if (presName) presName.textContent = `${pName} is presenting screen`;
      }
    }
    this._updateGridLayout();
  }

  _clearPresentationMode() {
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
        // Initiate WebRTC offers for existing participants
        this.webrtc.createOffer(p.socketId);
      });
      this._updateParticipantCount();
    });

    // New user joined
    socket.on('user-connected', ({ socketId, userId, profile }) => {
      this.participants.set(socketId, { socketId, userId, profile });
      this._addParticipantToPanel(socketId, userId, profile, false);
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
    });

    // Whiteboard Toggle
    socket.on('whiteboard-toggle-event', ({ active, presenter, username, socketId }) => {
      if (active) {
        const presId = presenter === 'local' ? socketId : presenter;
        this._setPresentationMode('whiteboard', presId);
        showToast('info', `${username || 'Someone'} activated whiteboard`);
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
    document.getElementById('micBtn')?.addEventListener('click', () => {
      this.isMuted = !this.isMuted;
      this.webrtc?.toggleAudio(this.isMuted);
      this.socket.sendMediaState(this.isMuted, this.isVideoOff);
      this._updateMicBtn();
    });

    // Camera
    document.getElementById('cameraBtn')?.addEventListener('click', () => {
      this.isVideoOff = !this.isVideoOff;
      this.webrtc?.toggleVideo(this.isVideoOff);
      this.socket.sendMediaState(this.isMuted, this.isVideoOff);
      this._updateCameraBtn();
      this._updateLocalVideoDisplay();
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

    // End call
    document.getElementById('endCallBtn')?.addEventListener('click', () => {
      if (confirm('Leave this meeting?')) this._endCall();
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
        // Update local tile video to screen
        const localVideo = document.querySelector('#tile-local video');
        if (localVideo) {
          localVideo.srcObject = stream;
          localVideo.classList.add('screen');
        }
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
      // Restore local video
      const localVideo = document.querySelector('#tile-local video');
      if (localVideo) {
        localVideo.srcObject = this.webrtc.localStream;
        localVideo.classList.remove('screen');
      }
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
    const item = document.createElement('div');
    item.className = 'participant-item';
    item.id = `participant-${socketId || 'local'}`;
    item.innerHTML = `
      <div class="avatar avatar-sm" style="background:${color}">${initials}</div>
      <span class="participant-name">${escapeHtml(name)}</span>
      ${isLocal ? '<span class="participant-you">You</span>' : ''}
      <div class="participant-status">
        <span class="status-icon mi" id="pstatus-mic-${socketId || 'local'}">mic</span>
      </div>
    `;
    list.appendChild(item);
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
        url: data.file.public_url
      });

      this.socket.sendFileShared(this.roomId, {
        id: data.file.id,
        name: file.name,
        size: file.size,
        type: file.type,
        url: data.file.public_url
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
        id: f.id, name: f.file_name, size: f.file_size, type: f.file_type, url: f.public_url
      }));
    } catch {}
  }

  _addFileToPanel(fileData) {
    const list = document.getElementById('filesList');
    if (!list) return;
    const icon = getFileIcon(fileData.type);
    const item = document.createElement('div');
    item.className = 'file-item';
    item.innerHTML = `
      <span class="file-icon">${icon}</span>
      <div class="file-info">
        <div class="file-name" title="${escapeHtml(fileData.name)}">${escapeHtml(fileData.name)}</div>
        <div class="file-meta">${formatFileSize(fileData.size)}</div>
      </div>
      <a href="${escapeHtml(fileData.url)}" target="_blank" rel="noopener noreferrer" download class="file-dl-btn" data-tooltip="Download">${materialIcon('download')}</a>
    `;
    list.appendChild(item);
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
