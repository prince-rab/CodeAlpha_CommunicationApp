/**
 * ConnectHub — Utility Functions
 */

// ── Toast Notifications ──────────────────────────────────────
let _toastContainer = null;

function getToastContainer() {
  if (!_toastContainer) {
    _toastContainer = document.getElementById('toast-container');
  }
  return _toastContainer;
}

export function showToast(type, title, message = '', duration = 4000) {
  const container = getToastContainer();
  if (!container) return;

  const icons = { success: 'check_circle', error: 'error', warning: 'warning', info: 'info' };
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    ${materialIcon(icons[type] || icons.info, 'toast-icon')}
    <div class="toast-body">
      <div class="toast-title">${escapeHtml(title)}</div>
      ${message ? `<div class="toast-message">${escapeHtml(message)}</div>` : ''}
    </div>
    <button class="toast-close" aria-label="Close">${materialIcon('close')}</button>
  `;

  const closeBtn = toast.querySelector('.toast-close');
  const remove = () => {
    toast.classList.add('removing');
    setTimeout(() => toast.remove(), 300);
  };
  closeBtn.addEventListener('click', remove);

  container.appendChild(toast);
  if (duration > 0) setTimeout(remove, duration);
  return toast;
}

export function materialIcon(name, className = '') {
  return `<span class="mi ${className}">${escapeHtml(name)}</span>`;
}

// ── Page Loader ──────────────────────────────────────────────
export function hideLoader() {
  const loader = document.getElementById('pageLoader');
  if (!loader) return;
  loader.classList.add('fade-out');
  setTimeout(() => loader.remove(), 500);
}

export function setLoaderStatus(text) {
  const el = document.getElementById('loaderStatus');
  if (el) el.textContent = text;
}

// ── HTML Escaping (XSS protection) ──────────────────────────
export function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

// ── Time formatting ──────────────────────────────────────────
export function formatTime(date) {
  return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDate(date) {
  const d = new Date(date);
  const now = new Date();
  const diffDays = Math.floor((now - d) / 86400000);
  if (diffDays === 0) return 'Today ' + formatTime(date);
  if (diffDays === 1) return 'Yesterday ' + formatTime(date);
  return d.toLocaleDateString();
}

export function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// ── File size formatting ─────────────────────────────────────
export function formatFileSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

// ── File icon by MIME type ───────────────────────────────────
export function getFileIcon(mimeType) {
  if (!mimeType) return materialIcon('description');
  if (mimeType.startsWith('image/')) return materialIcon('image');
  if (mimeType.startsWith('video/')) return materialIcon('movie');
  if (mimeType.startsWith('audio/')) return materialIcon('audio_file');
  if (mimeType === 'application/pdf') return materialIcon('picture_as_pdf');
  if (mimeType.includes('word')) return materialIcon('article');
  if (mimeType.includes('excel') || mimeType.includes('spreadsheet')) return materialIcon('table_chart');
  if (mimeType === 'application/zip') return materialIcon('folder_zip');
  if (mimeType === 'text/plain') return materialIcon('text_snippet');
  return materialIcon('description');
}

// ── Avatar initials ──────────────────────────────────────────
export function getInitials(name) {
  if (!name) return '?';
  return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
}

// ── Copy to clipboard ────────────────────────────────────────
export async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // fallback
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy');
    el.remove();
    return true;
  }
}

// ── API helper ───────────────────────────────────────────────
export async function apiRequest(method, path, body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const options = { method, headers };
  if (body && method !== 'GET') options.body = JSON.stringify(body);

  const res = await fetch(`/api${path}`, options);
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const err = new Error(data.error || `Request failed: ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ── Theme management ─────────────────────────────────────────
export function getStoredTheme() {
  return localStorage.getItem('connecthub_theme') || 'dark';
}

export function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('connecthub_theme', theme);
}

export function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}

// ── Debounce ─────────────────────────────────────────────────
export function debounce(fn, delay) {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => fn(...args), delay);
  };
}

// ── Generate random color for avatar background ──────────────
const AVATAR_COLORS = [
  '#4F46E5', '#7C3AED', '#EC4899', '#EF4444',
  '#F59E0B', '#10B981', '#06B6D4', '#3B82F6'
];
export function getAvatarColor(str) {
  let hash = 0;
  for (const c of (str || '')) hash = c.charCodeAt(0) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

// Init theme on page load
applyTheme(getStoredTheme());
