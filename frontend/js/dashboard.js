/**
 * ConnectHub — Dashboard Application
 */
import { showToast, hideLoader, formatDate, formatFileSize, getFileIcon, getInitials, getAvatarColor, escapeHtml, copyToClipboard, toggleTheme, materialIcon } from './utils.js';

export class DashboardApp {
  constructor(auth, session) {
    this.auth = auth;
    this.session = session;
    this.user = session.user;
    this.profile = null;
    this.rooms = [];
    this.currentPage = 'home';
    this._realtimeSub = null;
  }

  async init() {
    try {
      await this.loadProfile();
      this.setupNav();
      this.setupModals();
      this.setupTheme();
      await this.loadDashboardData();
      this.setupRealtimeNotifications();
      hideLoader();
    } catch (err) {
      console.error('Dashboard init error:', err);
      showToast('error', 'Failed to load dashboard', err.message);
      hideLoader();
    }
  }

  async loadProfile() {
    try {
      // Fast path: use profile cached at login time
      const cached = localStorage.getItem('connecthub_profile');
      if (cached) {
        this.profile = JSON.parse(cached);
        this.renderUserInfo();
      }
      // Always refresh from server in background
      const data = await this.auth.apiCall('GET', '/profiles/me');
      if (data?.profile) {
        this.profile = data.profile;
        localStorage.setItem('connecthub_profile', JSON.stringify(data.profile));
        this.renderUserInfo();
      } else if (!cached) {
        // Fallback to user metadata from session
        const meta = this.user?.user_metadata || {};
        this.profile = {
          id: this.user.id,
          full_name: meta.full_name || this.user.email?.split('@')[0] || 'User',
          username: meta.username || this.user.email?.split('@')[0] || 'user',
          avatar_url: meta.avatar_url || null,
          bio: ''
        };
        this.renderUserInfo();
      }
    } catch (err) {
      console.warn('Failed to load profile:', err.message);
      // Fallback: use whatever we have
      if (!this.profile) {
        this.profile = {
          id: this.user?.id,
          full_name: this.user?.email?.split('@')[0] || 'User',
          username: this.user?.email?.split('@')[0] || 'user',
          avatar_url: null
        };
        this.renderUserInfo();
      }
    }
  }

  renderUserInfo() {
    const p = this.profile;
    const name = p.full_name || p.username || this.user?.email || 'User';
    const email = this.user?.email || '';
    const initials = getInitials(name);
    const color = getAvatarColor(name);

    // Sidebar
    const sidebarName = document.getElementById('sidebarName');
    const sidebarEmail = document.getElementById('sidebarEmail');
    const sidebarAvatar = document.getElementById('sidebarAvatar');
    if (sidebarName) sidebarName.textContent = name;
    if (sidebarEmail) sidebarEmail.textContent = email;
    if (sidebarAvatar) {
      if (p.avatar_url) {
        sidebarAvatar.innerHTML = `<img src="${p.avatar_url}" alt="${escapeHtml(name)}" />`;
      } else {
        sidebarAvatar.textContent = initials;
        sidebarAvatar.style.background = color;
      }
    }

    // Profile page
    const profileAvatar = document.getElementById('profileAvatar');
    const profileName = document.getElementById('profileDisplayName');
    const profileUser = document.getElementById('profileUsername');
    const profileFullName = document.getElementById('profileFullName');
    const profileUsernameInput = document.getElementById('profileUsernameInput');
    const profileBio = document.getElementById('profileBio');

    if (profileAvatar) {
      if (p.avatar_url) {
        profileAvatar.innerHTML = `<img src="${p.avatar_url}" alt="${escapeHtml(name)}" />`;
      } else {
        profileAvatar.textContent = initials;
        profileAvatar.style.background = color;
      }
    }
    if (profileName) profileName.textContent = name;
    if (profileUser) profileUser.textContent = `@${p.username || ''}`;
    if (profileFullName) profileFullName.value = p.full_name || '';
    if (profileUsernameInput) profileUsernameInput.value = p.username || '';
    if (profileBio) profileBio.value = p.bio || '';

    // Header
    document.getElementById('pageSubtitle').textContent = `Welcome back, ${name.split(' ')[0]}`;
  }

  setupNav() {
    // Sidebar nav
    document.querySelectorAll('.nav-item[data-page]').forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        this.navigateTo(item.dataset.page);
        this.closeSidebar();
      });
    });

    // Mobile menu toggle
    const menuToggle = document.getElementById('menuToggle');
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');

    menuToggle?.addEventListener('click', () => {
      sidebar.classList.toggle('open');
      overlay.classList.toggle('active');
    });
    overlay?.addEventListener('click', () => this.closeSidebar());

    // User menu
    document.getElementById('userCard')?.addEventListener('click', () => {
      this.navigateTo('profile');
    });

    // Quick action buttons
    document.getElementById('createMeetingCard')?.addEventListener('click', () => this.openCreateMeetingModal());
    document.getElementById('joinMeetingCard')?.addEventListener('click', () => this.openJoinModal());
    document.getElementById('scheduleMeetingCard')?.addEventListener('click', () => this.navigateTo('schedule'));
    document.getElementById('newMeetingBtn')?.addEventListener('click', () => this.openCreateMeetingModal());
    document.getElementById('createMeetingBtn2')?.addEventListener('click', () => this.openCreateMeetingModal());
    document.getElementById('scheduleBtn')?.addEventListener('click', () => this.openScheduleModal());

    // Join meeting (direct code input on home page)
    document.getElementById('joinBtn')?.addEventListener('click', () => this.joinMeetingFromInput());
    document.getElementById('joinCodeInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.joinMeetingFromInput();
    });

    // Join via modal
    document.getElementById('joinModalBtn')?.addEventListener('click', () => this.joinMeetingFromModal());
    document.getElementById('joinModalInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.joinMeetingFromModal();
    });

    // Schedule form
    document.getElementById('scheduleForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.createScheduledMeeting();
    });

    // Logout
    document.getElementById('logoutBtn')?.addEventListener('click', () => {
      if (confirm('Are you sure you want to sign out?')) this.auth.logout();
    });

    // Profile form
    document.getElementById('profileForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.saveProfile();
    });

    // Avatar upload
    document.getElementById('avatarInput')?.addEventListener('change', (e) => {
      this.uploadAvatar(e.target.files[0]);
    });

    // Mark notifications read
    document.getElementById('markAllReadBtn')?.addEventListener('click', () => {
      this.markAllNotificationsRead();
    });

    // File upload
    document.getElementById('fileUploadInput')?.addEventListener('change', (e) => {
      this.uploadFiles(Array.from(e.target.files));
    });

    // Files sub-tabs navigation
    document.getElementById('myUploadsTabBtn')?.addEventListener('click', () => {
      document.getElementById('myUploadsTabBtn').classList.add('active');
      document.getElementById('accessedFilesTabBtn').classList.remove('active');
      document.getElementById('myUploadsPane').classList.remove('hidden');
      document.getElementById('accessedFilesPane').classList.add('hidden');
      document.getElementById('fileUploadLabel').classList.remove('hidden');
      this.loadFiles();
    });

    document.getElementById('accessedFilesTabBtn')?.addEventListener('click', () => {
      document.getElementById('myUploadsTabBtn').classList.remove('active');
      document.getElementById('accessedFilesTabBtn').classList.add('active');
      document.getElementById('myUploadsPane').classList.add('hidden');
      document.getElementById('accessedFilesPane').classList.remove('hidden');
      document.getElementById('fileUploadLabel').classList.add('hidden');
      this.loadAccessedFiles();
    });
  }

  closeSidebar() {
    document.getElementById('sidebar')?.classList.remove('open');
    document.getElementById('sidebarOverlay')?.classList.remove('active');
  }

  navigateTo(page) {
    this.currentPage = page;
    const pages = ['home', 'meetings', 'schedule', 'files', 'notifications', 'profile', 'settings'];

    // Hide all pages
    pages.forEach(p => {
      document.getElementById(`${p}Page`)?.classList.add('hidden');
    });

    // Show current page
    document.getElementById(`${page}Page`)?.classList.remove('hidden');

    // Update nav active state
    document.querySelectorAll('.nav-item[data-page]').forEach(item => {
      item.classList.toggle('active', item.dataset.page === page);
    });

    // Update header
    const titles = {
      home: ['Dashboard', 'Welcome back'],
      meetings: ['Meetings', 'Your meeting history'],
      schedule: ['Schedule', 'Plan upcoming meetings'],
      files: ['Files', 'Shared files'],
      notifications: ['Notifications', 'Stay up to date'],
      profile: ['Profile', 'Manage your account'],
      settings: ['Settings', 'App preferences']
    };
    const [title, subtitle] = titles[page] || ['Dashboard', ''];
    document.getElementById('pageTitle').textContent = title;
    document.getElementById('pageSubtitle').textContent = subtitle;

    // Load page-specific data
    if (page === 'meetings') this.loadAllMeetings();
    if (page === 'schedule') this.loadScheduledMeetings();
    if (page === 'files') {
      const myUploadsBtn = document.getElementById('myUploadsTabBtn');
      if (myUploadsBtn) {
        myUploadsBtn.click();
      } else {
        this.loadFiles();
      }
    }
    if (page === 'notifications') this.loadNotifications();
  }

  setupModals() {
    // Create meeting modal
    document.getElementById('createMeetingForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.createMeeting();
    });

    // Close modal buttons
    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.closeModal)?.classList.add('hidden');
      });
    });

    // Close on overlay click
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.classList.add('hidden');
      });
    });
  }

  openCreateMeetingModal() {
    document.getElementById('createMeetingModal')?.classList.remove('hidden');
    document.getElementById('meetingTitle')?.focus();
  }

  setupTheme() {
    const toggle = document.getElementById('themeToggle');
    const darkModeToggle = document.getElementById('darkModeToggle');

    toggle?.addEventListener('click', () => {
      const newTheme = toggleTheme();
      toggle.innerHTML = materialIcon(newTheme === 'dark' ? 'dark_mode' : 'light_mode');
      if (darkModeToggle) darkModeToggle.checked = newTheme === 'dark';
    });

    darkModeToggle?.addEventListener('change', () => {
      const theme = darkModeToggle.checked ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', theme);
      localStorage.setItem('connecthub_theme', theme);
      const themeToggleBtn = document.getElementById('themeToggle');
      if (themeToggleBtn) themeToggleBtn.innerHTML = materialIcon(theme === 'dark' ? 'dark_mode' : 'light_mode');
    });

    // Set initial state
    const theme = document.documentElement.getAttribute('data-theme');
    if (toggle) toggle.innerHTML = materialIcon(theme === 'dark' ? 'dark_mode' : 'light_mode');
    if (darkModeToggle) darkModeToggle.checked = theme !== 'light';
  }

  async loadDashboardData() {
    await Promise.all([
      this.loadRecentMeetings(),
      this.loadStats()
    ]);
  }

  async loadStats() {
    try {
      const data = await this.auth.apiCall('GET', '/rooms');
      const rooms = data.rooms || [];
      document.getElementById('statMeetings').textContent = rooms.length;
    } catch {}
  }

  async loadRecentMeetings() {
    try {
      const data = await this.auth.apiCall('GET', '/rooms');
      this.rooms = data.rooms || [];
      const list = document.getElementById('meetingList');
      if (!list) return;

      if (this.rooms.length === 0) {
        list.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon">${materialIcon('video_call')}</div>
            <div class="empty-state-title">No meetings yet</div>
            <div class="empty-state-desc">Create your first meeting to get started</div>
          </div>`;
        return;
      }

      list.innerHTML = this.rooms.slice(0, 5).map(room => this.renderMeetingCard(room)).join('');
      this.attachMeetingCardHandlers(list);
    } catch (err) {
      console.error('Failed to load meetings:', err);
    }
  }

  renderMeetingCard(room) {
    const isActive = room.is_active;
    const isHost = room.host_id === this.user?.id;
    const statusBadge = isActive
      ? `<span class="badge badge-success">Live</span>`
      : `<span class="badge" style="background:var(--glass-bg); color:var(--text-muted)">Ended</span>`;
    return `
      <div class="meeting-card ${isActive ? 'active' : ''}" data-room-code="${escapeHtml(room.room_code)}" data-room-id="${escapeHtml(room.id)}">
        <div class="meeting-icon">${materialIcon('videocam')}</div>
        <div class="meeting-info">
          <div class="meeting-title">${escapeHtml(room.title)}</div>
          <div class="meeting-meta">
            <span>${materialIcon('key')} ${escapeHtml(room.room_code)}</span>
            <span>${formatDate(room.created_at)}</span>
            ${statusBadge}
          </div>
        </div>
        <div class="meeting-actions">
          ${isActive ? `<button class="btn btn-primary btn-sm join-btn">Join ${materialIcon('arrow_forward')}</button>` : ''}
          <button class="btn btn-ghost btn-sm copy-btn" data-tooltip="Copy link">${materialIcon('link')}</button>
          ${isHost ? `<button class="btn btn-ghost btn-sm delete-btn" data-tooltip="Delete meeting" style="color:var(--error-color)">${materialIcon('delete')}</button>` : ''}
        </div>
      </div>
    `;
  }

  attachMeetingCardHandlers(container) {
    container.querySelectorAll('.join-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const card = btn.closest('[data-room-code]');
        this.goToMeeting(card.dataset.roomCode);
      });
    });
    container.querySelectorAll('.copy-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const card = btn.closest('[data-room-code]');
        const url = `${window.location.origin}/pages/meeting.html?room=${card.dataset.roomCode}`;
        await copyToClipboard(url);
        showToast('success', 'Link copied!', url);
      });
    });
    container.querySelectorAll('.delete-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const card = btn.closest('[data-room-id]');
        const roomId = card.dataset.roomId;
        if (confirm('Are you sure you want to delete this meeting? This will delete all its chat and files history.')) {
          try {
            await this.auth.apiCall('DELETE', `/rooms/${roomId}`);
            showToast('success', 'Meeting deleted successfully');
            await this.loadRecentMeetings();
            if (this.currentPage === 'meetings') await this.loadAllMeetings();
            await this.loadStats();
          } catch (err) {
            showToast('error', 'Failed to delete meeting', err.message);
          }
        }
      });
    });
    container.querySelectorAll('.meeting-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.meeting-actions')) return;
        if (card.dataset.roomCode) this.goToMeeting(card.dataset.roomCode);
      });
    });
  }

  async goToMeeting(roomCode) {
    const raw = roomCode.trim().toUpperCase().replace(/\s|-/g, '');
    const formatted = raw.length >= 10
      ? `${raw.slice(0,3)}-${raw.slice(3,7)}-${raw.slice(7)}`
      : raw;

    const confirmJoin = confirm(`Do you want to join the meeting: ${formatted}?`);
    if (!confirmJoin) return;

    try {
      // Pre-flight check
      await this.auth.apiCall('GET', `/rooms/${formatted}`);
      // If successful (requires no password), join immediately
      window.location.href = `/pages/meeting.html?room=${formatted}`;
    } catch (err) {
      if (err.message.includes('requires a password') || err.message.includes('requires_password')) {
        const password = prompt('This meeting requires a password. Please enter the password to join:');
        if (password === null) return; // cancelled
        
        try {
          // Pre-flight verify password
          await this.auth.apiCall('GET', `/rooms/${formatted}?password=${encodeURIComponent(password)}`);
          window.location.href = `/pages/meeting.html?room=${formatted}&pw=${encodeURIComponent(password)}`;
        } catch (pwErr) {
          alert(pwErr.message || 'Incorrect room password');
        }
      } else {
        alert(err.message || 'Cannot join meeting');
      }
    }
  }

  async createMeeting() {
    const btn = document.getElementById('createMeetingSubmitBtn');
    const btnText = document.getElementById('createMeetingBtnText');
    const spinner = document.getElementById('createMeetingSpinner');
    btn.disabled = true;
    btnText.textContent = 'Creating...';
    spinner.classList.remove('hidden');

    try {
      const body = {
        title: document.getElementById('meetingTitle').value || 'My Meeting',
        description: document.getElementById('meetingDesc').value,
        password: document.getElementById('meetingPassword').value || null,
        chat_enabled: document.getElementById('chatEnabled').checked,
        whiteboard_enabled: document.getElementById('whiteboardEnabled').checked,
        screen_share_enabled: document.getElementById('screenShareEnabled').checked
      };

      const data = await this.auth.apiCall('POST', '/rooms', body);
      document.getElementById('createMeetingModal').classList.add('hidden');
      showToast('success', 'Meeting created!', `Room code: ${data.room.room_code}`);
      this.goToMeeting(data.room.room_code);
    } catch (err) {
      showToast('error', 'Failed to create meeting', err.message);
    } finally {
      btn.disabled = false;
      btnText.textContent = 'Start Meeting';
      spinner.classList.add('hidden');
    }
  }

  joinMeetingFromInput() {
    const input = document.getElementById('joinCodeInput');
    const code = input?.value.trim().toUpperCase().replace(/\s|-/g, '');
    if (!code) {
      showToast('warning', 'Enter a room code', 'Please enter a valid meeting code');
      input?.focus();
      return;
    }
    const formatted = code.length >= 10
      ? `${code.slice(0,3)}-${code.slice(3,7)}-${code.slice(7)}`
      : code;
    this.goToMeeting(formatted);
  }

  openJoinModal() {
    document.getElementById('joinMeetingModal')?.classList.remove('hidden');
    document.getElementById('joinModalInput')?.focus();
  }

  joinMeetingFromModal() {
    const input = document.getElementById('joinModalInput');
    const raw = input?.value.trim().toUpperCase().replace(/\s|-/g, '');
    if (!raw) {
      showToast('warning', 'Enter a room code');
      input?.focus();
      return;
    }
    const formatted = raw.length >= 10
      ? `${raw.slice(0,3)}-${raw.slice(3,7)}-${raw.slice(7)}`
      : raw;
    document.getElementById('joinMeetingModal')?.classList.add('hidden');
    this.goToMeeting(formatted);
  }

  openScheduleModal() {
    document.getElementById('scheduleModal')?.classList.remove('hidden');
    // Set default scheduled time to 1 hour from now
    const d = new Date(Date.now() + 3600000);
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString().slice(0, 16);
    const input = document.getElementById('scheduleDateTime');
    if (input) input.value = local;
    document.getElementById('scheduleTitle')?.focus();
  }

  async createScheduledMeeting() {
    const btn = document.getElementById('scheduleSubmitBtn');
    const btnText = document.getElementById('scheduleBtnText');
    if (btn) btn.disabled = true;
    if (btnText) btnText.textContent = 'Scheduling...';
    try {
      const body = {
        title: document.getElementById('scheduleTitle')?.value || 'Scheduled Meeting',
        description: document.getElementById('scheduleDesc')?.value || '',
        scheduled_at: new Date(document.getElementById('scheduleDateTime')?.value).toISOString(),
        duration_minutes: parseInt(document.getElementById('scheduleDuration')?.value) || 60,
        password: document.getElementById('schedulePassword')?.value || null
      };
      const data = await this.auth.apiCall('POST', '/schedule', body);
      document.getElementById('scheduleModal')?.classList.add('hidden');
      showToast('success', 'Meeting scheduled!', `${body.title} — ${new Date(body.scheduled_at).toLocaleString()}`);
      this.loadScheduledMeetings();
      // Reset form
      document.getElementById('scheduleForm')?.reset();
    } catch (err) {
      showToast('error', 'Failed to schedule meeting', err.message);
    } finally {
      if (btn) btn.disabled = false;
      if (btnText) btnText.textContent = 'Schedule Meeting';
    }
  }

  async loadScheduledMeetings() {
    const container = document.getElementById('schedulePage');
    if (!container) return;
    try {
      const data = await this.auth.apiCall('GET', '/schedule');
      const meetings = data.meetings || [];
      const listEl = document.getElementById('scheduleList');
      if (!listEl) return;
      if (meetings.length === 0) {
        listEl.innerHTML = `<div class="empty-state"><div class="empty-state-icon" style="font-size:2.5rem">📅</div><div class="empty-state-title">No scheduled meetings</div><div class="empty-state-desc">Schedule a meeting to see it here</div></div>`;
        return;
      }
      listEl.innerHTML = meetings.map(m => {
        const dt = new Date(m.scheduled_at);
        const isPast = dt < new Date();
        const isToday = dt.toDateString() === new Date().toDateString();
        const dateStr = isToday ? `Today ${dt.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}` : dt.toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
        const isHost = m.host_id === this.user?.id;
        return `
          <div class="meeting-card ${isPast ? '' : 'active'}" data-meeting-id="${m.id}" data-room-code="${escapeHtml(m.room_code || '')}">
            <div class="meeting-icon" style="background:rgba(79,70,229,0.15)">📅</div>
            <div class="meeting-info">
              <div class="meeting-title">${escapeHtml(m.title)}</div>
              <div class="meeting-meta">
                <span>🕐 ${dateStr}</span>
                <span>⏱ ${m.duration_minutes} min</span>
                ${m.room_code ? `<span class="badge badge-primary">${escapeHtml(m.room_code)}</span>` : ''}
                ${isPast ? `<span class="badge" style="color:var(--text-muted)">Past</span>` : `<span class="badge badge-success">Upcoming</span>`}
              </div>
            </div>
            <div class="meeting-actions">
              ${m.room_code ? `<button class="btn btn-primary btn-sm join-schedule-btn">Join</button>` : ''}
              <button class="btn btn-ghost btn-sm copy-schedule-btn">🔗</button>
              ${isHost ? `<button class="btn btn-ghost btn-sm delete-schedule-btn" style="color:var(--error-color)">🗑</button>` : ''}
            </div>
          </div>`;
      }).join('');

      // Attach handlers to scheduled meetings
      listEl.querySelectorAll('.join-schedule-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const card = btn.closest('[data-room-code]');
          this.goToMeeting(card.dataset.roomCode);
        });
      });
      listEl.querySelectorAll('.copy-schedule-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const card = btn.closest('[data-room-code]');
          const url = `${window.location.origin}/pages/meeting.html?room=${card.dataset.roomCode}`;
          await copyToClipboard(url);
          showToast('success', 'Link copied!', url);
        });
      });
      listEl.querySelectorAll('.delete-schedule-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const card = btn.closest('[data-meeting-id]');
          const meetingId = card.dataset.meetingId;
          if (confirm('Are you sure you want to delete this scheduled meeting?')) {
            try {
              await this.auth.apiCall('DELETE', `/schedule/${meetingId}`);
              showToast('success', 'Scheduled meeting deleted');
              this.loadScheduledMeetings();
            } catch (err) {
              showToast('error', 'Failed to delete scheduled meeting', err.message);
            }
          }
        });
      });
    } catch (err) {
      showToast('error', 'Failed to load schedule', err.message);
    }
  }

  async loadAllMeetings() {
    const container = document.getElementById('allMeetingsList');
    if (!container) return;
    try {
      const data = await this.auth.apiCall('GET', '/rooms');
      const rooms = data.rooms || [];
      if (rooms.length === 0) {
        container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">${materialIcon('video_call')}</div><div class="empty-state-title">No meetings</div></div>`;
        return;
      }
      container.innerHTML = `<div class="meeting-list">${rooms.map(r => this.renderMeetingCard(r)).join('')}</div>`;
      this.attachMeetingCardHandlers(container);
    } catch (err) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-title">Failed to load meetings</div></div>`;
    }
  }

  async loadFiles() {
    const container = document.getElementById('filesList');
    if (!container) return;
    try {
      const data = await this.auth.apiCall('GET', '/files');
      const files = data.files || [];
      if (files.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="grid-column:1/-1">
            <div class="empty-state-icon">${materialIcon('folder_open')}</div>
            <div class="empty-state-title">No files shared yet</div>
            <div class="empty-state-desc">Upload files or share them in a meeting</div>
          </div>`;
        return;
      }
      container.innerHTML = files.map(file => {
        const roomInfo = file.meeting_rooms ? `
          <div style="font-size:0.72rem; color:var(--brand-primary); margin-top:4px; display:inline-flex; align-items:center; gap:2px; font-weight:600" title="${escapeHtml(file.meeting_rooms.title)}">
            <span class="mi" style="font-size:0.85rem">videocam</span> ${escapeHtml(file.meeting_rooms.room_code)}
          </div>
        ` : `
          <div style="font-size:0.72rem; color:var(--text-muted); margin-top:4px">
            Direct Upload
          </div>
        `;
        return `
          <div class="file-card" data-file-id="${file.id}" style="background:var(--card-bg); padding:var(--spacing-md); border-radius:12px; border:1px solid var(--border-color); display:flex; flex-direction:column; align-items:center; text-align:center">
            <div class="file-icon" style="font-size:2.5rem; margin-bottom:12px">${getFileIcon(file.file_type)}</div>
            <div class="file-info" style="flex:1; min-width:0; width:100%">
              <div class="file-name" style="font-weight:600; font-size:0.9rem; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; margin-bottom:4px" title="${escapeHtml(file.file_name)}">${escapeHtml(file.file_name)}</div>
              <div class="file-meta" style="font-size:0.75rem; color:var(--text-muted); display:flex; flex-direction:column; align-items:center;">
                <span>${formatFileSize(file.file_size)}</span>
                ${roomInfo}
              </div>
            </div>
            <div class="file-actions" style="display:flex; justify-content:space-between; margin-top:16px; width:100%; gap:8px">
              <a href="${file.public_url}" target="_blank" download class="btn btn-ghost btn-sm" style="padding:6px; flex:1; display:flex; justify-content:center; align-items:center" title="Download">${materialIcon('download')}</a>
              <button class="btn btn-ghost btn-sm delete-file-btn" style="padding:6px; flex:1; color:var(--error-color); display:flex; justify-content:center; align-items:center" title="Delete">${materialIcon('delete')}</button>
            </div>
          </div>
        `;
      }).join('');

      this.attachFileHandlers(container);
    } catch (err) {
      container.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="empty-state-title">Failed to load files</div></div>`;
    }
  }

  async loadAccessedFiles() {
    const container = document.getElementById('accessedFilesList');
    if (!container) return;
    container.innerHTML = `
      <div class="skeleton" style="height:120px; border-radius:12px"></div>
      <div class="skeleton" style="height:120px; border-radius:12px"></div>
    `;
    try {
      const data = await this.auth.apiCall('GET', '/files/accessed');
      const accesses = data.accesses || [];
      if (accesses.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="grid-column:1/-1">
            <div class="empty-state-icon">${materialIcon('folder_open')}</div>
            <div class="empty-state-title">No accessed files</div>
            <div class="empty-state-desc">Files saved during meetings will appear here</div>
          </div>`;
        return;
      }
      container.innerHTML = accesses.map(acc => `
        <div class="file-card" style="background:var(--card-bg); padding:var(--spacing-md); border-radius:12px; border:1px solid var(--border-color); display:flex; flex-direction:column; align-items:center; text-align:center">
          <div class="file-icon" style="font-size:2.5rem; margin-bottom:12px">${getFileIcon(acc.file_type)}</div>
          <div class="file-info" style="flex:1; min-width:0; width:100%">
            <div class="file-name" style="font-weight:600; font-size:0.9rem; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; margin-bottom:4px" title="${escapeHtml(acc.file_name)}">${escapeHtml(acc.file_name)}</div>
            <div class="file-meta" style="font-size:0.75rem; color:var(--text-muted); display:flex; flex-direction:column; align-items:center; gap:2px">
              <span>Owner: <strong>${escapeHtml(acc.owner_name)}</strong></span>
              <span style="color:var(--brand-primary); font-weight:600; display:inline-flex; align-items:center; gap:2px;">
                <span class="mi" style="font-size:0.85rem">videocam</span> ${escapeHtml(acc.meeting_code)}
              </span>
              <span style="font-size:0.7rem; color:var(--text-muted)">${new Date(acc.accessed_at).toLocaleString()}</span>
            </div>
          </div>
          <div class="file-actions" style="display:flex; justify-content:center; margin-top:16px; width:100%">
            <a href="${acc.public_url}" target="_blank" download class="btn btn-primary btn-sm" style="padding:6px; flex:1; display:flex; justify-content:center; align-items:center; gap:4px; font-size:0.75rem;" title="Download">${materialIcon('download')} Download</a>
          </div>
        </div>
      `).join('');
    } catch (err) {
      container.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="empty-state-title">Failed to load accessed files</div></div>`;
    }
  }

  attachFileHandlers(container) {
    container.querySelectorAll('.delete-file-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const card = btn.closest('[data-file-id]');
        const fileId = card.dataset.fileId;
        if (confirm('Are you sure you want to delete this file? This action cannot be undone.')) {
          try {
            await this.auth.apiCall('DELETE', `/files/${fileId}`);
            showToast('success', 'File deleted successfully');
            this.loadFiles();
          } catch (err) {
            showToast('error', 'Failed to delete file', err.message);
          }
        }
      });
    });
  }

  async uploadFiles(files) {
    for (const file of files) {
      try {
        const formData = new FormData();
        formData.append('file', file);
        const session = await this.auth.getSession();
        const res = await fetch('/api/files/upload', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${session.access_token}` },
          body: formData
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        showToast('success', 'File uploaded!', file.name);
        this.loadFiles();
      } catch (err) {
        showToast('error', 'Upload failed', err.message);
      }
    }
  }

  async loadNotifications() {
    const container = document.getElementById('notifList');
    if (!container) return;
    try {
      const { data, error } = await this.auth.supabase
        .from('notifications')
        .select('*')
        .eq('user_id', this.user.id)
        .order('created_at', { ascending: false })
        .limit(50);

      if (error || !data?.length) {
        container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">${materialIcon('notifications')}</div><div class="empty-state-title">No notifications</div><div class="empty-state-desc">You're all caught up!</div></div>`;
        return;
      }

      container.innerHTML = data.map(n => `
        <div class="notif-item ${n.is_read ? '' : 'unread'}" data-notif-id="${n.id}">
          ${!n.is_read ? '<div class="notif-dot"></div>' : '<div style="width:8px"></div>'}
          <div>
            <div class="notif-text"><strong>${escapeHtml(n.title)}</strong><br/>${escapeHtml(n.body || '')}</div>
            <div class="notif-time">${formatDate(n.created_at)}</div>
          </div>
        </div>
      `).join('');

      const unread = data.filter(n => !n.is_read).length;
      const badge = document.getElementById('navNotifBadge');
      if (badge) {
        badge.textContent = unread;
        badge.classList.toggle('hidden', unread === 0);
      }
    } catch (err) {
      console.error('Failed to load notifications:', err);
    }
  }

  async markAllNotificationsRead() {
    try {
      await this.auth.supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', this.user.id);
      this.loadNotifications();
      showToast('success', 'All notifications marked as read');
    } catch {}
  }

  async saveProfile() {
    const btn = document.getElementById('saveProfileBtn');
    const text = document.getElementById('saveProfileText');
    const spinner = document.getElementById('saveSpinner');
    btn.disabled = true;
    text.textContent = 'Saving...';
    spinner.classList.remove('hidden');

    try {
      const body = {
        full_name: document.getElementById('profileFullName').value,
        username: document.getElementById('profileUsernameInput').value,
        bio: document.getElementById('profileBio').value
      };
      const data = await this.auth.apiCall('PATCH', '/profiles/me', body);
      this.profile = data.profile;
      this.renderUserInfo();
      showToast('success', 'Profile updated!');
    } catch (err) {
      showToast('error', 'Failed to update profile', err.message);
    } finally {
      btn.disabled = false;
      text.textContent = 'Save Changes';
      spinner.classList.add('hidden');
    }
  }

  async uploadAvatar(file) {
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('avatar', file);
      const session = await this.auth.getSession();
      const res = await fetch('/api/profiles/avatar', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${session.access_token}` },
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      this.profile.avatar_url = data.avatar_url;
      this.renderUserInfo();
      showToast('success', 'Avatar updated!');
    } catch (err) {
      showToast('error', 'Failed to upload avatar', err.message);
    }
  }

  setupRealtimeNotifications() {
    try {
      this._realtimeSub = this.auth.supabase
        .channel('notifications')
        .on('postgres_changes', {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${this.user.id}`
        }, (payload) => {
          showToast('info', payload.new.title, payload.new.body);
          const badge = document.getElementById('navNotifBadge');
          if (badge) {
            const count = parseInt(badge.textContent || '0') + 1;
            badge.textContent = count;
            badge.classList.remove('hidden');
          }
        })
        .subscribe();
    } catch (err) {
      console.warn('Realtime notifications unavailable:', err.message);
    }
  }
}
